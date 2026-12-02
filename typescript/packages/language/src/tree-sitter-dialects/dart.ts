import type { Node } from 'web-tree-sitter'
import type { HandlerParam, HandlerParams } from '../step-defs.ts'
import { decodeSimpleOrHexEscape } from './escape-decode.ts'
import { type LanguageSpec, toRange } from './types.ts'

// Verified against tree-sitter-dart-orchard 0.7.1 and all 26 conformance
// bundles (2026-12-02). Dart authors steps through a `steps<Ctx>(…)` builder,
// so a step def is a `stimulus`/`sensor` METHOD call, in either of two shapes
// that share the outer `method_invocation` and differ only in its `function:`
// field:
//
//   fixture..stimulus('…', …)   (unconditional|conditional)_cascade_section
//                                 > method_invocation
//                                     function: (cascade_selector (identifier))
//   s.stimulus('…', …)          method_invocation
//                                 function: (unconditional_assignable_selector
//                                             <receiver> (assignable_operator)
//                                             (identifier))
//   s?.stimulus('…', …)         … function: (conditional_assignable_selector …)
//
// In the selector forms the method name is the LAST named child (the receiver
// comes first and may itself be an identifier), hence the trailing `.` anchor.
// A bare `stimulus('…')` call (function: (identifier)) is not the author API
// and is deliberately not matched.
//
// The expression is the FIRST argument (anchored), so string literals inside
// the handler are never mistaken for it, and the handler is the SECOND
// (anchored too: unanchored, a call with extra arguments matches once per
// argument). Comments are named siblings in this grammar and defeat a bare `.`
// anchor, so every gap between arguments allows them explicitly.
const METHOD_NAME = `[
    (cascade_selector (identifier) @function-name)
    (unconditional_assignable_selector (identifier) @function-name .)
    (conditional_assignable_selector (identifier) @function-name .)
  ]`

// This grammar's `string_literal` has NO content child: the text lives in the
// gaps between its anonymous quote tokens, and one node also swallows
// adjacent-string concatenation ('a' 'b') and interpolation ('$x', '${x}').
// A query cannot negate a child, so "a single plain literal" is asserted on
// the node text instead: one quote pair, raw or not, single/double/triple,
// with no unescaped `$` outside a raw string. Anything else is skipped, the
// way the other dialects skip a non-literal expression.
const NOT_TRIPLE_SINGLE = "(?!''')"
const NOT_TRIPLE_DOUBLE = '(?!""")'
const COOKED = String.raw`[^\\$]|\\[^]`
const PLAIN_LITERAL = [
  "r'[^']*'",
  'r"[^"]*"',
  String.raw`'(?:[^'\\$]|\\[^])*'`,
  String.raw`"(?:[^"\\$]|\\[^])*"`,
  `r'''(?:${NOT_TRIPLE_SINGLE}[^])*'''`,
  `r"""(?:${NOT_TRIPLE_DOUBLE}[^])*"""`,
  `'''(?:${NOT_TRIPLE_SINGLE}(?:${COOKED}))*'''`,
  `"""(?:${NOT_TRIPLE_DOUBLE}(?:${COOKED}))*"""`,
].join('|')

// Escape a regexp source for a tree-sitter query string literal.
function queryString(source: string): string {
  return `"${source.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

const IS_PLAIN_LITERAL = queryString(`^(?:${PLAIN_LITERAL})$`)

const COMMENTS = '[(comment) (documentation_comment)]*'

const STEP_DEFINITION_QUERY = `
(method_invocation
  function: ${METHOD_NAME}
  arguments: (argument_part
    (arguments
      . ${COMMENTS} .
      (argument (string_literal) @expression)
      . ${COMMENTS} .
      (argument (_) @handler)?))
  (#match? @function-name "^(stimulus|sensor)$")
  (#match? @expression ${IS_PLAIN_LITERAL})
) @root
`

// A custom parameter type is `param('name', <regexp>, [parse, format])`. The
// regexp is `RegExp(r'…')` — a (method_invocation), or a (new_expression) when
// written `new RegExp(…)`; its first argument is the pattern, and trailing
// named arguments such as `caseSensitive:` are ignored — or a bare string
// literal. Two patterns, so the `RegExp` name check applies only where there
// is a constructor call.
const PARAMETER_TYPE_QUERY = `
(method_invocation
  function: ${METHOD_NAME}
  arguments: (argument_part
    (arguments
      . ${COMMENTS} .
      (argument (string_literal) @name)
      . ${COMMENTS} .
      (argument [
        (method_invocation
          function: (identifier) @regexp-constructor
          arguments: (argument_part
            (arguments . ${COMMENTS} . (argument (string_literal) @regexp-value))))
        (new_expression
          (type_identifier) @regexp-constructor
          (arguments . ${COMMENTS} . (argument (string_literal) @regexp-value)))
      ])))
  (#eq? @function-name "param")
  (#eq? @regexp-constructor "RegExp")
  (#match? @name ${IS_PLAIN_LITERAL})
  (#match? @regexp-value ${IS_PLAIN_LITERAL})
) @root

(method_invocation
  function: ${METHOD_NAME}
  arguments: (argument_part
    (arguments
      . ${COMMENTS} .
      (argument (string_literal) @name)
      . ${COMMENTS} .
      (argument (string_literal) @regexp-value)))
  (#eq? @function-name "param")
  (#match? @name ${IS_PLAIN_LITERAL})
  (#match? @regexp-value ${IS_PLAIN_LITERAL})
) @root
`

// Dart's single-character escapes. Every other escaped character stands for
// itself (\\, \', \", \$, …) — the fallback in decodeEscape.
const SIMPLE_ESCAPES: Readonly<Record<string, string>> = {
  n: '\n',
  r: '\r',
  f: '\f',
  b: '\b',
  t: '\t',
  v: '\v',
}

// One escape starting at `text[at]` (the backslash). Returns the decoded text
// and how many source characters it consumed.
function decodeEscape(text: string, at: number): readonly [string, number] {
  const braced = /^\\u\{([0-9a-fA-F]{1,6})\}/.exec(text.slice(at, at + 10))
  if (braced?.[1] !== undefined) {
    return [String.fromCodePoint(Number.parseInt(braced[1], 16)), braced[0].length]
  }
  const unicode = /^\\u([0-9a-fA-F]{4})/.exec(text.slice(at, at + 6))
  if (unicode?.[1] !== undefined) {
    return [String.fromCharCode(Number.parseInt(unicode[1], 16)), 6]
  }
  if (/^\\x[0-9a-fA-F]{2}/.test(text.slice(at, at + 4))) {
    return [decodeSimpleOrHexEscape(text.slice(at + 1, at + 4), SIMPLE_ESCAPES) ?? '', 4]
  }
  // Take a whole code point, so an escaped astral character isn't split.
  const next = String.fromCodePoint(text.codePointAt(at + 1) ?? 0x5c)
  if (at + 1 >= text.length) return ['\\', 1]
  return [decodeSimpleOrHexEscape(next, SIMPLE_ESCAPES) ?? next, 1 + next.length]
}

// Decoded from the node TEXT, since the grammar exposes no content node (see
// PLAIN_LITERAL). The queries only let a single plain literal through, so the
// text is exactly: optional `r`, an opening quote, the body, the same quote.
function decodeString(node: Node): string {
  const text = node.text
  const raw = text.startsWith('r')
  const unprefixed = raw ? text.slice(1) : text
  const triple = unprefixed.startsWith("'''") || unprefixed.startsWith('"""')
  const quote = triple ? 3 : 1
  let body = unprefixed.slice(quote, unprefixed.length - quote)
  // A multi-line string drops a line break directly after its opening quotes
  // (along with any whitespace before that break).
  if (triple) body = body.replace(/^[ \t]*\r?\n/, '')
  if (raw) return body
  let out = ''
  for (let i = 0; i < body.length; ) {
    if (body[i] === '\\') {
      const [decoded, consumed] = decodeEscape(body, i)
      out += decoded
      i += consumed
    } else {
      out += body[i]
      i++
    }
  }
  return out
}

const PARAMETER_MODIFIERS: ReadonlySet<string> = new Set([
  'final_builtin',
  'const_builtin',
  'inferred_type',
  'covariant',
  'required',
  'late',
  'comment',
])

// (formal_parameter <modifiers>? <type nodes>* name: (identifier)). The type is
// several sibling nodes — `String?` is (type_identifier)(nullable_type),
// `List<int>` is (type_identifier)(type_arguments) — so its text is sliced from
// the source between the first type node and the name. An untyped parameter
// (`(state, n) => …`) is a lone (identifier) with NO `name` field.
function handlerParam(parameter: Node): HandlerParam {
  const name = parameter.childForFieldName('name')
  if (!name) return { name: parameter.text, typeText: '' }
  const typeNodes = parameter.children.filter(
    (c): c is Node =>
      c !== null && c.endIndex <= name.startIndex && !PARAMETER_MODIFIERS.has(c.type),
  )
  const first = typeNodes[0]
  const typeText = first
    ? parameter.text
        .slice(first.startIndex - parameter.startIndex, name.startIndex - parameter.startIndex)
        .trim()
    : ''
  return { name: name.text, typeText }
}

// (function_expression parameters: (formal_parameter_list …)). Positional
// parameters are direct (formal_parameter) children; optional (`[int? a]`) and
// named (`{required int n}`) ones sit inside an (optional_formal_parameters)
// wrapper, flattened here. Like TypeScript, the leading state parameter is
// included — the first entry is the state, the rest are the step's arguments.
function extractHandlerParams(handlerNode: Node): HandlerParams | undefined {
  const list = handlerNode.childForFieldName('parameters')
  const entries =
    list?.namedChildren.filter(
      (c): c is Node =>
        c !== null && (c.type === 'formal_parameter' || c.type === 'optional_formal_parameters'),
    ) ?? []
  const params = entries.flatMap((entry) =>
    entry.type === 'formal_parameter'
      ? [entry]
      : entry.namedChildren.filter((c): c is Node => c?.type === 'formal_parameter'),
  )
  if (params.length === 0) return undefined
  return {
    // biome-ignore lint/style/noNonNullAssertion: params non-empty implies entries non-empty
    range: toRange(entries[0]!, entries[entries.length - 1]!),
    params: params.map(handlerParam),
  }
}

export const dartSpec: LanguageSpec = {
  stepDefQuery: STEP_DEFINITION_QUERY,
  parameterTypeQuery: PARAMETER_TYPE_QUERY,
  decodeString,
  // A tear-off (`..stimulus('…', handler)`) is an (identifier), not a closure:
  // there is no parameter list to read.
  extractHandlerParams: (handlerNode) =>
    handlerNode.type === 'function_expression' ? extractHandlerParams(handlerNode) : undefined,
  resolveRegexp: decodeString,
}
