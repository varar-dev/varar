import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { createTreeSitterScanner } from '../src/tree-sitter-scanner.ts'
import { createTestGrammarLoader } from './test-grammar-loader.ts'

// Covers the Dart-specific pieces: the two call shapes (cascade section and
// ordinary method call), string decoding from node text (this grammar's
// string_literal has no content child), skipping non-literal expressions,
// `param` with a `RegExp(…)` constructor, and handler parameter extraction.
async function dartScanner() {
  return createTreeSitterScanner(createTestGrammarLoader(), ['dart'])
}

async function stepDefs(src: string) {
  return (await dartScanner()).discoverStepDefs('x.steps.dart', src)
}

async function expressions(src: string) {
  return (await stepDefs(src)).map((d) => d.expression)
}

describe('dart dialect', () => {
  test('extracts kind + expression from a cascade on the steps builder', async () => {
    const src = `import 'package:varar/varar.dart';

typedef Ctx = ({int total});

final fixture = steps<Ctx>(() => (total: 0))
  // a comment between cascade sections
  ..stimulus('I add {int}', (Ctx state, int n) => (total: state.total + n))
  ..sensor('the total is {int}', (Ctx state) => state.total);
`
    const defs = await stepDefs(src)
    expect(defs.map((d) => [d.kind, d.expression])).toEqual([
      ['stimulus', 'I add {int}'],
      ['sensor', 'the total is {int}'],
    ])
    expect(defs[0]?.expressionRange).toEqual({
      start: { line: 7, character: 14 },
      end: { line: 7, character: 27 },
    })
    // The call range starts at the method name, not at the `..` operator.
    expect(defs[0]?.callRange.start).toEqual({ line: 7, character: 5 })
  })

  test('extracts ordinary method calls on a variable, a member, and null-aware forms', async () => {
    const src = `void register(Steps<Ctx> s, Holder? h) {
  s.stimulus('plain call', (Ctx state) => state);
  s.sensor('plain sensor', (Ctx state) => 1);
  this.s.stimulus('member receiver', (Ctx state) => state);
  h?.steps.stimulus('null-aware receiver', (Ctx state) => state);
  h?.stimulus('null-aware call', (Ctx state) => state);
  s?..sensor('null-aware cascade', (Ctx state) => 1);
  s..stimulus('statement cascade', (Ctx state) => state)..sensor('second section', (Ctx state) => 1);
}
`
    expect((await stepDefs(src)).map((d) => [d.kind, d.expression])).toEqual([
      ['stimulus', 'plain call'],
      ['sensor', 'plain sensor'],
      ['stimulus', 'member receiver'],
      ['stimulus', 'null-aware receiver'],
      ['stimulus', 'null-aware call'],
      ['sensor', 'null-aware cascade'],
      ['stimulus', 'statement cascade'],
      ['sensor', 'second section'],
    ])
  })

  test('a bare function call and other method names are not step definitions', async () => {
    const src = `void main() {
  stimulus('bare function', () {});
  s.stimulate('other method', () {});
  s.param('name', RegExp(r'x'));
  s.stimulus.call('not the method', () {});
}
`
    expect(await expressions(src)).toEqual([])
  })

  test('a string inside the handler is not mistaken for the expression, and each call yields one def', async () => {
    const src = `final fixture = steps<Ctx>(() => 0)
  ..stimulus(
    'real expr',
    // a comment between the arguments
    (Ctx state) {
      throw StateError('inner');
    },
  )
  ..sensor('with extras', (Ctx state) => 'inner', 'third', 'fourth')
  ..sensor(/* leading */ 'commented', /* block */ /// doc
      (Ctx state, int n) => n);
`
    const defs = await stepDefs(src)
    expect(defs.map((d) => d.expression)).toEqual(['real expr', 'with extras', 'commented'])
    // A comment between the arguments does not hide the handler.
    expect(defs[0]?.handlerParams?.params).toEqual([{ name: 'state', typeText: 'Ctx' }])
    expect(defs[2]?.handlerParams?.params).toEqual([
      { name: 'state', typeText: 'Ctx' },
      { name: 'n', typeText: 'int' },
    ])
  })

  test('decodes single-, double-quoted and escaped strings', async () => {
    const src = [
      'final fixture = steps<Ctx>(() => 0)',
      `  ..stimulus('it\\'s {int} o\\'clock', (Ctx s) => s)`,
      `  ..stimulus("she said \\"hi\\"", (Ctx s) => s)`,
      `  ..stimulus("it's unescaped", (Ctx s) => s)`,
      `  ..stimulus('a "quoted" word', (Ctx s) => s)`,
      `  ..stimulus('back\\\\slash tab\\there nl\\nend', (Ctx s) => s)`,
      `  ..stimulus('costs \\$5 or £5 at the café', (Ctx s) => s)`,
      `  ..stimulus('hex \\x41 u4 \\u00e9 braced \\u{1F600} unknown \\q', (Ctx s) => s)`,
      `  ..stimulus('', (Ctx s) => s);`,
      '',
    ].join('\n')
    expect(await expressions(src)).toEqual([
      "it's {int} o'clock",
      'she said "hi"',
      "it's unescaped",
      'a "quoted" word',
      'back\\slash tab\there nl\nend',
      'costs $5 or £5 at the café',
      'hex A u4 é braced 😀 unknown q',
      '',
    ])
  })

  test('raw strings have no escapes; triple-quoted strings drop the leading line break', async () => {
    const src = [
      'final fixture = steps<Ctx>(() => 0)',
      `  ..stimulus(r'raw \\d+ $x \\n', (Ctx s) => s)`,
      `  ..stimulus(r"raw 'double' \\\\", (Ctx s) => s)`,
      `  ..stimulus('''triple 'q' "d" \\n''', (Ctx s) => s)`,
      `  ..stimulus("""`,
      `first line`,
      `second""", (Ctx s) => s)`,
      `  ..stimulus(r'''raw triple \\n $x''', (Ctx s) => s);`,
      '',
    ].join('\n')
    expect(await expressions(src)).toEqual([
      'raw \\d+ $x \\n',
      "raw 'double' \\\\",
      'triple \'q\' "d" \n',
      'first line\nsecond',
      'raw triple \\n $x',
    ])
  })

  test('skips expressions that are not one plain literal', async () => {
    const src = `final fixture = steps<Ctx>(() => 0)
  ..stimulus('adjacent ' 'strings', (Ctx s) => s)
  ..stimulus('interpolated $name', (Ctx s) => s)
  ..stimulus('interpolated \${name.length}', (Ctx s) => s)
  ..stimulus("""triple $name""", (Ctx s) => s)
  ..stimulus(r'raw ' 'then cooked', (Ctx s) => s)
  ..stimulus(expression, (Ctx s) => s)
  ..stimulus('kept', (Ctx s) => s);
`
    expect(await expressions(src)).toEqual(['kept'])
  })

  test('param extracts name and the bare pattern source', async () => {
    const scanner = await dartScanner()
    const src = [
      'final fixture = steps<Ctx>(() => 0)',
      `  ..param('airport', RegExp(r'[A-Z]{3}'), (String code) => code.toLowerCase())`,
      `  ..param('money', RegExp(r'£\\d+\\.\\d{2}'), parse, format)`,
      `  ..param("cooked", RegExp('\\\\d+\\\\.\\\\d{2}'))`,
      `  ..param('flags', RegExp(r'[a-z]+', caseSensitive: false), parse)`,
      `  ..param('literal', r'\\w+')`,
      `  ..param('legacy', new RegExp(r'\\d+'))`,
      `  ..param(/* a */ 'commented', // b`,
      `      RegExp(/* c */ r'[xy]'))`,
      `  ..param('not regexp', new Pattern(r'nope'))`,
      `  ..param('other', Pattern(r'nope'))`,
      `  ..param(name, RegExp(r'nope'))`,
      `  ..param('built', RegExp(r'a' 'b'));`,
      'void register(Steps<Ctx> s) {',
      `  s.param('plain', RegExp(r'x|y'), parse);`,
      '}',
      '',
    ].join('\n')
    expect(
      scanner.discoverParameterTypes('x.steps.dart', src).map((t) => [t.name, t.regexp]),
    ).toEqual([
      ['airport', '[A-Z]{3}'],
      ['money', '£\\d+\\.\\d{2}'],
      ['cooked', '\\d+\\.\\d{2}'],
      ['flags', '[a-z]+'],
      ['literal', '\\w+'],
      ['legacy', '\\d+'],
      ['commented', '[xy]'],
      ['plain', 'x|y'],
    ])
    // A param call is not a step definition.
    expect(scanner.discoverStepDefs('x.steps.dart', src)).toEqual([])
  })

  test('extracts handler parameters, the state first', async () => {
    const src = `final fixture = steps<Ctx>(() => 0)
  ..stimulus('arrow', (Ctx state, int n) => state)
  ..stimulus('block', (Object? state, String name) { return state; })
  ..stimulus('generic', (Ctx state, List<String> names, Map<String, int>? counts) => state)
  ..stimulus('record', (({String? dest}) state, DataTable table) => state)
  ..stimulus('untyped', (state, n) => state)
  ..stimulus('modifiers', (final Ctx state, var n) => state)
  ..stimulus('async', (Ctx state, String s) async {})
  ..stimulus('optional', (Ctx state, [int? a, int b = 2]) => state)
  ..stimulus('named', (Ctx state, {required int n}) => state);
`
    const byExpression = new Map((await stepDefs(src)).map((d) => [d.expression, d.handlerParams]))
    const params = (expression: string) => byExpression.get(expression)?.params
    expect(params('arrow')).toEqual([
      { name: 'state', typeText: 'Ctx' },
      { name: 'n', typeText: 'int' },
    ])
    expect(byExpression.get('arrow')?.range).toEqual({
      start: { line: 2, character: 24 },
      end: { line: 2, character: 40 },
    })
    expect(params('block')).toEqual([
      { name: 'state', typeText: 'Object?' },
      { name: 'name', typeText: 'String' },
    ])
    expect(params('generic')).toEqual([
      { name: 'state', typeText: 'Ctx' },
      { name: 'names', typeText: 'List<String>' },
      { name: 'counts', typeText: 'Map<String, int>?' },
    ])
    expect(params('record')).toEqual([
      { name: 'state', typeText: '({String? dest})' },
      { name: 'table', typeText: 'DataTable' },
    ])
    expect(params('untyped')).toEqual([
      { name: 'state', typeText: '' },
      { name: 'n', typeText: '' },
    ])
    expect(params('modifiers')).toEqual([
      { name: 'state', typeText: 'Ctx' },
      { name: 'n', typeText: '' },
    ])
    expect(params('async')).toEqual([
      { name: 'state', typeText: 'Ctx' },
      { name: 's', typeText: 'String' },
    ])
    expect(params('optional')).toEqual([
      { name: 'state', typeText: 'Ctx' },
      { name: 'a', typeText: 'int?' },
      { name: 'b', typeText: 'int' },
    ])
    // The range covers the whole list, the optional group's brackets included.
    expect(byExpression.get('optional')?.range).toEqual({
      start: { line: 9, character: 27 },
      end: { line: 9, character: 57 },
    })
    expect(params('named')).toEqual([
      { name: 'state', typeText: 'Ctx' },
      { name: 'n', typeText: 'int' },
    ])
  })

  test('a handler with no parameters, or a tear-off, has no handler params', async () => {
    const src = `final fixture = steps<Ctx>(() => 0)
  ..stimulus('no params', () {})
  ..stimulus('tear-off', handler)
  ..stimulus('member tear-off', Handlers.add)
  ..stimulus('no handler');
`
    const defs = await stepDefs(src)
    expect(defs.map((d) => [d.expression, d.handlerParams])).toEqual([
      ['no params', undefined],
      ['tear-off', undefined],
      ['member tear-off', undefined],
      ['no handler', undefined],
    ])
  })

  // languages.json drives extraction-conformance.test.ts; until Dart is listed
  // there, this pins the same contract directly: every bundle's Dart fixture
  // yields the identical (kind, expression) and (name, regexp) sets as the
  // TypeScript one. Bundles without a Dart fixture are skipped, not failed —
  // extraction-conformance owns the "every bundle has one" gate.
  test('every conformance bundle with a Dart fixture matches its TypeScript sibling', async () => {
    const bundlesDir = fileURLToPath(new URL('../../../../conformance/bundles', import.meta.url))
    const scanner = await createTreeSitterScanner(createTestGrammarLoader(), ['dart', 'typescript'])
    const extract = (dir: string, ext: string) => {
      const steps: string[] = []
      const types: string[] = []
      for (const fixture of readdirSync(dir).filter((f) => f.endsWith(ext))) {
        const source = readFileSync(join(dir, fixture), 'utf8')
        for (const d of scanner.discoverStepDefs(fixture, source)) {
          steps.push(`${d.kind}|${d.expression}`)
        }
        for (const t of scanner.discoverParameterTypes(fixture, source)) {
          types.push(`${t.name}|${t.regexp}`)
        }
      }
      return { steps: steps.sort(), types: types.sort() }
    }
    let compared = 0
    for (const entry of readdirSync(bundlesDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const dir = join(bundlesDir, entry.name)
      if (!readdirSync(dir).some((f) => f.endsWith('.steps.dart'))) continue
      const dart = extract(dir, '.steps.dart')
      expect(dart, entry.name).toEqual(extract(dir, '.steps.ts'))
      expect(dart.steps.length, entry.name).toBeGreaterThan(0)
      compared++
    }
    expect(compared).toBeGreaterThan(0)
  })
})
