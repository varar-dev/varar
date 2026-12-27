import { resolve } from 'node:path'
import { describe, expect, test } from 'vitest'
import { generateVirtualModule, isVararOathId, vararVitestPlugin } from '../src/plugin.ts'

describe('isVararOathId', () => {
  const oaths = new Set(['/abs/docs/hello.md', '/abs/docs/airport.md'])

  test('true when the id is a configured oath file', () => {
    expect(isVararOathId('/abs/docs/hello.md', oaths)).toBe(true)
  })

  test('false for a markdown file that is not a configured oath', () => {
    expect(isVararOathId('/abs/README.md', oaths)).toBe(false)
  })

  test('strips a vite query suffix before matching', () => {
    expect(isVararOathId('/abs/docs/hello.md?v=123', oaths)).toBe(true)
  })
})

describe('generateVirtualModule', () => {
  test("inlines the config's diagnostic levels for the runtime plan", () => {
    const out = generateVirtualModule({
      oathPath: '/abs/foo.md',
      stepImports: [],
      source: 'I open the vault.\n',
      diagnostics: { 'example-without-sensor': 'error' },
    })
    expect(out).toContain('diagnostics: {"example-without-sensor":"error"}')
  })

  test('squeezes all imports and setup onto line 1 and places each test call on its example line', () => {
    const out = generateVirtualModule({
      oathPath: '/abs/foo.md',
      stepImports: ['/abs/account.steps.ts'],
      source: 'Narration.\n\nThe answer is 42.\n',
      examples: [{ name: 'The answer is 42', key: 'The answer is 42', line: 3, col: 1 }],
    })
    const lines = out.split('\n')
    // Header: everything the tests need, on one line, so the identity line
    // mapping holds for every following line.
    expect(lines[0]).toContain("import { test } from 'vitest'")
    // Generated code may only import from packages the CONSUMER directly
    // depends on (@varar/vitest, vitest) — a bare '@varar/core'
    // would not resolve from the oath's path under pnpm's strict layout.
    expect(lines[0]).toContain(
      "import { collectVararExamples, vararConsumedBody, vararTestBody } from '@varar/vitest/runtime'",
    )
    expect(lines[0]).not.toContain("from '@varar/core'")
    expect(lines[0]).toContain('import "/abs/account.steps.ts"')
    expect(lines[0]).toContain('const PATH = "/abs/foo.md"')
    // Line 2 is filler, line 3 carries the static test registration: a string
    // literal name (so editors can discover it without running anything) and a
    // body looked up by index at runtime.
    expect(lines[1]).toBe('')
    expect(lines[2]).toBe(
      'test("The answer is 42", vararTestBody(EXAMPLES, 0, "The answer is 42", PATH))',
    )
  })

  test('indents the test call to the example column', () => {
    const out = generateVirtualModule({
      oathPath: '/abs/foo.md',
      stepImports: [],
      source: '- The answer is 42.\n',
      examples: [{ name: 'The answer is 42', key: 'The answer is 42', line: 2, col: 3 }],
    })
    expect(out.split('\n')[1]).toBe(
      '  test("The answer is 42", vararTestBody(EXAMPLES, 0, "The answer is 42", PATH))',
    )
  })

  test('an example on line 1 shares the header line', () => {
    const out = generateVirtualModule({
      oathPath: '/abs/foo.md',
      stepImports: [],
      source: 'The answer is 42.\n',
      examples: [{ name: 'The answer is 42', key: 'The answer is 42', line: 1, col: 1 }],
    })
    const first = out.split('\n')[0] ?? ''
    expect(first).toContain('collectVararExamples')
    expect(first).toContain('test("The answer is 42", vararTestBody(EXAMPLES, 0,')
  })

  test('forwards the static example count so the runtime can guard against a stale transform', () => {
    const out = generateVirtualModule({
      oathPath: '/abs/foo.md',
      stepImports: [],
      source: 'The answer is 42.\n',
      examples: [{ name: 'The answer is 42', key: 'The answer is 42', line: 1, col: 1 }],
    })
    expect(out).toContain('expectedCount: 1')
    expect(out).toContain('stepFiles: []')
    // No test(...) callsites other than the per-example ones: editors doing
    // static AST discovery must not see phantom diagnostic/guard tests.
    expect(out.match(/test\(/g)).toHaveLength(1)
  })

  test('inlines the oath baseline so the runtime can run the read-only drift gate', () => {
    const out = generateVirtualModule({
      oathPath: '/abs/foo.md',
      stepImports: [],
      source: 'The answer is 42.\n',
      examples: [{ name: 'The answer is 42', key: 'The answer is 42', line: 1, col: 1 }],
      baseline: { paragraphs: ['The answer is 42'] },
    })
    expect(out).toContain('"paragraphs":["The answer is 42"]')
    expect(out).toContain('baseline:')
  })

  test('inlines a null baseline when the oath is not yet in varar.lock', () => {
    const out = generateVirtualModule({
      oathPath: '/abs/foo.md',
      stepImports: [],
      examples: [],
    })
    expect(out).toContain('baseline: null')
  })

  // #121: the oaths may run in a sandbox that never sees VARAR_UPDATE, so the
  // flag is decided here, in Node, and travels inside the module.
  test('inlines whether this run accepts drift', () => {
    const base = { oathPath: '/abs/foo.md', stepImports: [], examples: [] }
    expect(generateVirtualModule({ ...base, update: true })).toContain('update: true')
    expect(generateVirtualModule(base)).toContain('update: false')
  })
})

describe('vararVitestPlugin', () => {
  test('returns a vite plugin object with name and load hook', () => {
    const plugin = vararVitestPlugin()
    expect(plugin.name).toBe('@varar/vitest')
    expect(typeof plugin.load).toBe('function')
  })

  // An oath's transform depends on files other than the oath (step files, the
  // lock, the config, other oaths), which vitest's on-disk module cache does
  // not know about. Cached, a step-file edit kept failing as a stale transform
  // until the cache was cleared by hand (#124).
  test('keeps oath modules out of vitest’s on-disk module cache', async () => {
    const cwd = resolve(import.meta.dirname, '../../../../examples/typescript-vitest')
    const plugin = vararVitestPlugin({ cwd })
    await (plugin.configResolved as () => Promise<void>)()
    let generator: ((ctx: { id: string }) => unknown) | undefined
    const configure = plugin.configureVitest as (ctx: {
      defineCacheKeyGenerator: (g: (ctx: { id: string }) => unknown) => void
    }) => void
    configure({ defineCacheKeyGenerator: (g) => (generator = g) })
    expect(generator?.({ id: resolve(cwd, 'varar/airport.md') })).toBe(false)
    expect(generator?.({ id: resolve(cwd, 'src/varar/airport.steps.ts') })).toBeUndefined()
  })
})
