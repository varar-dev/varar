import { CucumberExpression, type Node, NodeType } from '@cucumber/cucumber-expressions'
import type { Registry } from './registry.ts'

// A cucumber expression broken down into its top-level segments. Positions
// (`start`/`end`) are character offsets within the original expression
// string, so callers can splice/replace portions safely.
export type ExpressionSegment =
  | {
      readonly kind: 'literal'
      readonly text: string
      readonly start: number
      readonly end: number
    }
  | {
      readonly kind: 'param'
      readonly name: string
      readonly start: number
      readonly end: number
    }
  | {
      // Optional ( `(foo)` ) and alternation ( `red/green` ) groups don't
      // carry a runtime value the way a parameter does; we keep them as
      // opaque literal-ish slices so the differ can still detect rewrites.
      readonly kind: 'opaque'
      readonly text: string
      // The concrete strings this group can contribute to a matching
      // sentence: `['s', '']` for `(s)`, `['The', 'the']` for `The/the`. A
      // document says one of these, never the notation itself — which is why
      // rendering a site needs to CHOOSE rather than emit `text`.
      readonly alternatives: ReadonlyArray<string>
      readonly start: number
      readonly end: number
    }

export function expressionSegments(
  expression: string,
  registry: Registry,
): ReadonlyArray<ExpressionSegment> {
  // CucumberExpression's AST is the canonical decomposition. We construct one
  // just to read `ast` — every other side effect (regex generation, parameter
  // type resolution) is harmless because we throw the instance away.
  const compiled = new CucumberExpression(expression, registry.parameterTypes)
  const root = compiled.ast
  return childrenToSegments(root, expression)
}

function childrenToSegments(root: Node, source: string): ReadonlyArray<ExpressionSegment> {
  // The cucumber-expressions AST splits text into per-token children
  // (word/whitespace), so we walk children and coalesce neighboring TEXT_NODEs
  // into a single literal segment whose positions span the whole run.
  const out: ExpressionSegment[] = []
  let literalStart: number | undefined
  let literalEnd: number | undefined
  const flush = (): void => {
    if (literalStart !== undefined && literalEnd !== undefined) {
      out.push({
        kind: 'literal',
        text: source.slice(literalStart, literalEnd),
        start: literalStart,
        end: literalEnd,
      })
      literalStart = undefined
      literalEnd = undefined
    }
  }
  for (const child of root.nodes ?? []) {
    if (child.type === NodeType.text) {
      if (literalStart === undefined) literalStart = child.start
      literalEnd = child.end
      continue
    }
    flush()
    out.push(nonLiteralSegment(child, source))
  }
  flush()
  return out
}

function nonLiteralSegment(node: Node, source: string): ExpressionSegment {
  const slice = source.slice(node.start, node.end)
  if (node.type === NodeType.parameter) {
    // Strip the surrounding `{...}` to recover the parameter type name.
    const name = slice.startsWith('{') && slice.endsWith('}') ? slice.slice(1, -1) : slice
    return { kind: 'param', name, start: node.start, end: node.end }
  }
  // optional, alternation, expression — treat the raw text as opaque.
  return {
    kind: 'opaque',
    text: slice,
    alternatives: alternativesOf(node, source),
    start: node.start,
    end: node.end,
  }
}

// What a group can render as in a document. An optional may also render as
// nothing, which is why the empty string is one of its alternatives.
function alternativesOf(node: Node, source: string): ReadonlyArray<string> {
  if (node.type === NodeType.optional) {
    return [source.slice(node.start + 1, node.end - 1), '']
  }
  if (node.type === NodeType.alternation) {
    return (node.nodes ?? []).map((alt) => source.slice(alt.start, alt.end))
  }
  return [source.slice(node.start, node.end)]
}

// Plan describing how each parameter in the OLD expression maps onto the NEW
// expression. Consumers (the rename refactor) use this to decide what to do
// with each .md site's captured values.
export type ParamFate =
  | {
      readonly kind: 'kept'
      readonly oldIndex: number
      readonly newIndex: number
      // The parameter's name stayed the same (e.g., {string} → {string}).
      // Values can be reused verbatim.
      readonly nameUnchanged: boolean
    }
  | {
      // Parameter at this OLD index no longer exists in the NEW expression.
      // The matching value in each site should be stripped.
      readonly kind: 'removed'
      readonly oldIndex: number
    }
  | {
      // Parameter at this NEW index didn't exist in the OLD expression. The
      // refactor needs to acquire a value for each site (prompt the user).
      readonly kind: 'added'
      readonly newIndex: number
      readonly name: string
    }

export type ExpressionDiff = {
  readonly oldSegments: ReadonlyArray<ExpressionSegment>
  readonly newSegments: ReadonlyArray<ExpressionSegment>
  readonly paramFates: ReadonlyArray<ParamFate>
  // Literal portions changed (e.g., `I greet` → `I welcome`). The cascade
  // rewrites the .md sites' literal text from this signal.
  readonly literalChanged: boolean
}

// Render an expression by replacing each parameter slot with a concrete value
// supplied by the caller, emitting optional and alternation groups VERBATIM —
// `checkout(s)` stays `checkout(s)`.
//
// That makes this the wrong function for writing into a document, where the
// notation matches neither branch and the step silently stops running. Use
// `renderExpressionForSite` for that. This one renders an expression for
// display, where the notation is the point.
//
// Throws if `values.length` doesn't match the number of parameters in the
// expression — callers that need partial coverage should handle add/remove
// fates first.
export function renderExpression(
  expression: string,
  values: ReadonlyArray<string>,
  registry: Registry,
): string {
  const segs = expressionSegments(expression, registry)
  let out = ''
  let i = 0
  for (const s of segs) {
    if (s.kind === 'param') {
      const v = values[i]
      if (v === undefined) {
        throw new Error(
          `renderExpression: only ${values.length} value(s) provided but expression "${expression}" has ${
            segs.filter((s) => s.kind === 'param').length
          } parameter(s)`,
        )
      }
      out += v
      i++
    } else {
      out += s.text
    }
  }
  if (i !== values.length) {
    throw new Error(
      `renderExpression: ${values.length} value(s) provided but expression "${expression}" only has ${i} parameter(s)`,
    )
  }
  return out
}

export function diffExpressions(
  oldExpression: string,
  newExpression: string,
  registry: Registry,
): ExpressionDiff {
  const oldSegments = expressionSegments(oldExpression, registry)
  const newSegments = expressionSegments(newExpression, registry)

  const oldParams = oldSegments.filter(
    (s): s is Extract<ExpressionSegment, { kind: 'param' }> => s.kind === 'param',
  )
  const newParams = newSegments.filter(
    (s): s is Extract<ExpressionSegment, { kind: 'param' }> => s.kind === 'param',
  )

  const paramFates: ParamFate[] = []

  // Phase A: walk old parameters in order. If the same OLD index has a NEW
  // parameter at the same position (positional alignment), pair them. This
  // is the common case — order/count unchanged.
  const newConsumed = new Set<number>()
  for (let i = 0; i < oldParams.length; i++) {
    const nextNew = newParams[i]
    if (nextNew) {
      newConsumed.add(i)
      paramFates.push({
        kind: 'kept',
        oldIndex: i,
        newIndex: i,
        // biome-ignore lint/style/noNonNullAssertion: i is within oldParams bounds (loop index)
        nameUnchanged: oldParams[i]!.name === nextNew.name,
      })
    } else {
      paramFates.push({ kind: 'removed', oldIndex: i })
    }
  }
  for (let j = 0; j < newParams.length; j++) {
    if (newConsumed.has(j)) continue
    // biome-ignore lint/style/noNonNullAssertion: j is within newParams bounds (loop index)
    paramFates.push({ kind: 'added', newIndex: j, name: newParams[j]!.name })
  }

  // Phase B: did any non-parameter (literal/opaque) segment change?
  const oldLiterals = oldSegments
    .filter((s) => s.kind !== 'param')
    .map((s) => (s.kind === 'literal' ? s.text : s.text))
    .join('')
  const newLiterals = newSegments
    .filter((s) => s.kind !== 'param')
    .map((s) => (s.kind === 'literal' ? s.text : s.text))
    .join('')
  const literalChanged = oldLiterals !== newLiterals

  return { oldSegments, newSegments, paramFates, literalChanged }
}

// ---------------------------------------------------------------------------
// Rendering one match site across a rename.
//
// `renderExpression` emits an optional or alternation group verbatim, which is
// right for a snippet and wrong for a document: writing `checkout(s)` into a
// sentence produces text that matches neither `checkout` nor `checkouts`, so
// the step silently stops running and the assertion stops existing. A site has
// to CHOOSE a branch, and the old site's own text is the evidence for which.

export type SiteRender =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: string }

// Guard against a pathological expression: every group multiplies the number
// of renderings we try. Ten groups is already far past anything readable.
const MAX_COMBINATIONS = 1024

function combinationCount(segments: ReadonlyArray<ExpressionSegment>): number {
  let n = 1
  for (const s of segments) if (s.kind === 'opaque') n *= Math.max(1, s.alternatives.length)
  return n
}

// Render `segments` with the i-th combination of opaque choices, recording
// which branch each group took. Parameters consume `values` in order.
function renderCombination(
  segments: ReadonlyArray<ExpressionSegment>,
  values: ReadonlyArray<string>,
  combination: number,
): { readonly text: string; readonly choices: ReadonlyMap<string, string> } {
  const choices = new Map<string, string>()
  let rest = combination
  let out = ''
  let i = 0
  for (const s of segments) {
    if (s.kind === 'param') {
      out += values[i] ?? ''
      i++
    } else if (s.kind === 'opaque') {
      const n = Math.max(1, s.alternatives.length)
      const chosen = s.alternatives[rest % n] ?? ''
      rest = Math.floor(rest / n)
      choices.set(s.text, chosen)
      out += chosen
    } else {
      out += s.text
    }
  }
  return { text: out, choices }
}

// Which branch did each group in `expression` take, to produce `text` at this
// site? Found by rendering every combination and looking for the one that
// reproduces the site verbatim. Undefined when none does — the site was not
// written by this expression, or the values no longer describe it.
function choicesAtSite(
  expression: string,
  text: string,
  values: ReadonlyArray<string>,
  registry: Registry,
): ReadonlyMap<string, string> | undefined {
  const segments = expressionSegments(expression, registry)
  const total = combinationCount(segments)
  if (total > MAX_COMBINATIONS) return undefined
  for (let c = 0; c < total; c++) {
    const rendered = renderCombination(segments, values, c)
    if (rendered.text === text) return rendered.choices
  }
  return undefined
}

// Rebuild one match site for a renamed step.
//
// Each group in the new expression takes the branch the old site used for the
// group with the same notation — so `checkout(s)` written as `checkout` stays
// `checkout`. A group with no counterpart in the old expression has no
// evidence behind it, and this refuses rather than guessing: refusing a rename
// is a minor annoyance, silently deleting an assertion is not.
//
// The result is then re-matched against the new expression. That invariant —
// a rename must leave every site matching — is what makes this safe generally
// rather than for optionals alone.
export function renderExpressionForSite(params: {
  readonly oldExpression: string
  readonly oldText: string
  readonly newExpression: string
  readonly values: ReadonlyArray<string>
  readonly registry: Registry
}): SiteRender {
  const { oldExpression, oldText, newExpression, values, registry } = params
  const newSegments = expressionSegments(newExpression, registry)
  const paramCount = newSegments.filter((s) => s.kind === 'param').length
  if (paramCount !== values.length) {
    return {
      ok: false,
      reason: `"${newExpression}" has ${paramCount} parameter(s) but the site captured ${values.length}`,
    }
  }

  const evidence = choicesAtSite(oldExpression, oldText, values, registry)
  let out = ''
  let i = 0
  for (const s of newSegments) {
    if (s.kind === 'param') {
      out += values[i] ?? ''
      i++
      continue
    }
    if (s.kind !== 'opaque') {
      out += s.text
      continue
    }
    // A group that survived the rename unchanged keeps the branch this site
    // already used. Otherwise there is nothing to go on.
    const chosen = evidence?.get(s.text)
    if (chosen === undefined) {
      return {
        ok: false,
        reason:
          `cannot tell which way to write "${s.text}" in "${oldText}" — ` +
          `rename to an expression without a new optional or alternation group, ` +
          `or edit the sentences by hand`,
      }
    }
    out += chosen
  }

  // Verify the write: the text we are about to put in the document must match
  // the expression we are about to put in the step definition.
  if (new CucumberExpression(newExpression, registry.parameterTypes).match(out) === null) {
    return {
      ok: false,
      reason: `rewriting "${oldText}" as "${out}" would stop it matching "${newExpression}"`,
    }
  }
  return { ok: true, text: out }
}
