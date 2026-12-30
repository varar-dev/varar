import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  type CellDiff,
  CellMismatchError,
  compareDocString,
  type Diagnostic,
  type OathBaseline,
} from '@varar/core'
import { comparator, steps } from '@varar/varar'
import { _resetBuilder } from '@varar/varar/registry'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { collectVararExamples, stepsOutsideGlobsMessage, vararTestBody } from '../src/runtime.ts'

beforeEach(() => _resetBuilder())
afterEach(() => {
  _resetBuilder()
  delete process.env.VARAR_UPDATE
})

// Capture diagnostics instead of the default reporter (which would register
// real vitest tests inside this test file).
function capturingReporter(): {
  reporter: { diagnostic: (d: Diagnostic) => void }
  diags: Diagnostic[]
} {
  const diags: Diagnostic[] = []
  return { reporter: { diagnostic: (d) => diags.push(d) }, diags }
}

function fakeCtx() {
  const meta: { vararResult?: { name: string; status: string; lines: ReadonlyArray<number> } } = {}
  return { ctx: { task: { meta } }, meta }
}

test('collectVararExamples returns one indexed example per BDD example, with step lines', async () => {
  const calls: string[] = []
  const { stimulus } = steps(() => ({}))
  stimulus('I have {int} cukes', (_ctx, n) => {
    calls.push(`have:${n as number}`)
  })
  stimulus('I eat {int}', (_ctx, n) => {
    calls.push(`eat:${n as number}`)
  })

  const examples = collectVararExamples('belly.md', '# Eating\n\nI have 5 cukes. I eat 2.', {
    reporter: { diagnostic: () => {} },
  })
  // Paragraph-as-test: one paragraph becomes one example, named by its
  // heading and keyed by the entire paragraph (with the trailing terminator
  // stripped) — ADR 0017.
  expect(examples.map((e) => e.name)).toEqual(['Eating'])
  expect(examples.map((e) => e.key)).toEqual(['I have 5 cukes. I eat 2'])
  expect(examples[0]?.lines).toEqual([3])
  await examples[0]?.run()
  expect(calls).toEqual(['have:5', 'eat:2'])
})

test('the drift gate reports a baseline example that no longer matches', () => {
  // No steps registered, so "The vault is sealed." matches nothing; the
  // baseline says it was an example → drift.
  const baseline: OathBaseline = { paragraphs: ['The vault is sealed'] }
  const { reporter, diags } = capturingReporter()
  collectVararExamples('vault.md', 'The vault is sealed.', { reporter, baseline })
  expect(diags.map((d) => d.code)).toContain('drift')
  expect(diags.find((d) => d.code === 'drift')?.message).toContain('The vault is sealed')
})

test('the drift gate stays quiet when the baseline example still matches', () => {
  const { stimulus } = steps(() => ({}))
  stimulus('I open the vault', () => {})
  const baseline: OathBaseline = { paragraphs: ['I open the vault'] }
  const { reporter, diags } = capturingReporter()
  collectVararExamples('vault.md', 'I open the vault.', { reporter, baseline })
  expect(diags.map((d) => d.code)).not.toContain('drift')
})

// #220: varar.config.json's `diagnostics`, inlined by the plugin, sets the
// level of `example-without-sensor`. The default reporter fails the run on
// errors only, so a warning passes and an error is a failing test.
test('an example without a sensor is a warning, or an error when the config says so', () => {
  const { stimulus } = steps(() => ({}))
  stimulus('I open the vault', () => {})
  const found = (diagnostics?: { 'example-without-sensor': 'off' | 'warn' | 'error' }) => {
    const { reporter, diags } = capturingReporter()
    collectVararExamples('vault.md', 'I open the vault.', {
      reporter,
      ...(diagnostics ? { diagnostics } : {}),
    })
    return diags.map((d) => [d.code, d.severity])
  }
  expect(found()).toEqual([['example-without-sensor', 'warning']])
  expect(found({ 'example-without-sensor': 'error' })).toEqual([
    ['example-without-sensor', 'error'],
  ])
  expect(found({ 'example-without-sensor': 'off' })).toEqual([])
})

test('VARAR_UPDATE skips the drift gate', () => {
  process.env.VARAR_UPDATE = '1'
  const baseline: OathBaseline = { paragraphs: ['The vault is sealed'] }
  const { reporter, diags } = capturingReporter()
  collectVararExamples('vault.md', 'The vault is sealed.', { reporter, baseline })
  // The drift is accepted; what remains is an oath in which nothing runs.
  expect(diags.map((d) => d.code)).toEqual(['oath-without-examples'])
})

// #121: under a sandboxed pool (workerd, a browser) this process never sees
// the shell's VARAR_UPDATE, so the flag the plugin inlined is what counts.
test('the inlined update flag accepts drift where the environment cannot say so', () => {
  delete process.env.VARAR_UPDATE
  const baseline: OathBaseline = { paragraphs: ['The vault is sealed'] }
  const { reporter, diags } = capturingReporter()
  collectVararExamples('vault.md', 'The vault is sealed.', { reporter, baseline, update: true })
  // The drift is accepted; what remains is an oath in which nothing runs.
  expect(diags.map((d) => d.code)).toEqual(['oath-without-examples'])
})

test('the inlined update flag wins over this process’s own environment', () => {
  process.env.VARAR_UPDATE = '1'
  const baseline: OathBaseline = { paragraphs: ['The vault is sealed'] }
  const { reporter, diags } = capturingReporter()
  collectVararExamples('vault.md', 'The vault is sealed.', { reporter, baseline, update: false })
  expect(diags.map((d) => d.code)).toContain('drift')
})

test('vararTestBody runs the example and attaches a passed vararResult to the task meta', async () => {
  const { stimulus } = steps(() => ({}))
  stimulus('I pass', () => {})
  const examples = collectVararExamples('ok.md', 'I pass.', { reporter: { diagnostic: () => {} } })
  const { ctx, meta } = fakeCtx()
  await vararTestBody(examples, 0, 'I pass', 'ok.md')(ctx)
  expect(meta.vararResult).toMatchObject({ name: 'I pass', status: 'passed', lines: [1] })
})

test('vararTestBody attaches a failed vararResult and rethrows when the example fails', async () => {
  const { stimulus } = steps(() => ({}))
  stimulus('I fail', () => {
    throw new Error('boom')
  })
  const examples = collectVararExamples('bad.md', 'I fail.', { reporter: { diagnostic: () => {} } })
  const { ctx, meta } = fakeCtx()
  await expect(vararTestBody(examples, 0, 'I fail', 'bad.md')(ctx)).rejects.toThrow('boom')
  expect(meta.vararResult).toMatchObject({ name: 'I fail', status: 'failed', lines: [1] })
})

test('vararTestBody fails loudly when the transform is stale (name or index mismatch)', async () => {
  const { ctx } = fakeCtx()
  await expect(vararTestBody([], 0, 'gone', 'x.md')(ctx)).rejects.toThrow(/stale/)
})

const sp = (startOffset: number, endOffset: number) => ({
  startOffset,
  endOffset,
  startLine: 1,
  startCol: 1,
  endLine: 1,
  endCol: 1,
})
const span = sp(0, 1)
const cell = (at: ReturnType<typeof sp>, expected: string, actual: string): CellDiff => ({
  column: 'c',
  span: at,
  expected,
  actual,
  ok: expected === actual,
})

async function rethrown(error: Error): Promise<Error & { expected?: string; actual?: string }> {
  const { stimulus } = steps(() => ({}))
  stimulus('It mismatches', () => {
    throw error
  })
  const examples = collectVararExamples('diff.md', 'It mismatches.', {
    reporter: { diagnostic: () => {} },
  })
  const { ctx } = fakeCtx()
  return vararTestBody(
    examples,
    0,
    'It mismatches',
    'diff.md',
  )(ctx).then(
    () => {
      throw new Error('expected the example to fail')
    },
    (e: Error) => e,
  )
}

test('a single-cell mismatch rethrows with the bare cell values as expected/actual', async () => {
  const e = await rethrown(new CellMismatchError([cell(sp(3, 13), 'JMK', 'JFK')]))
  expect(e.expected).toBe('JMK')
  expect(e.actual).toBe('JFK')
})

test('multiple mismatched cells diff as value lists in document order', async () => {
  // Deliberately passed out of document order; the spans put LGR first.
  const e = await rethrown(
    new CellMismatchError([cell(sp(10, 13), 'JMK', 'JFK'), cell(sp(3, 6), 'LGR', 'LHR')]),
  )
  expect(e.expected).toBe('["LGR", "JMK"]')
  expect(e.actual).toBe('["LHR", "JFK"]')
})

test('a doc string mismatch rethrows with the full expected/actual text', async () => {
  const diff = compareDocString('hello\nthere\n', 'hello\nworld\n', span)
  const e = await rethrown(new CellMismatchError([diff!]))
  expect(e.expected).toBe('"hello\\nworld\\n"')
  expect(e.actual).toBe('"hello\\nthere\\n"')
})

test('a plain error rethrows without expected/actual', async () => {
  const e = await rethrown(new Error('boom'))
  expect(e.expected).toBeUndefined()
  expect(e.actual).toBeUndefined()
})

// #124: a parameter type declared in a helper that a step file imports, but
// that the `steps` globs do not match, is invisible to the build-time plan.
// That is a setup error with one fix, not a stale transform a re-run cures.
test('names a steps() call from a file the steps globs do not match', () => {
  const message = stepsOutsideGlobsMessage({
    path: 'varar/loan.md',
    called: ['/p/src/varar/loan.steps.ts', 'file:///p/src/varar/dateParam.ts'],
    stepFiles: ['/p/src/varar/loan.steps.ts'],
    stepGlobs: ['src/varar/**/*.steps.ts'],
    cwd: '/p',
  })
  expect(message).toContain('varar/loan.md: steps() is called in src/varar/dateParam.ts,')
  expect(message).toContain('(src/varar/**/*.steps.ts) do not match')
  expect(message).toContain('`dateParam.steps.ts`')
})

test('stays quiet when every steps() call comes from a matched step file', () => {
  const message = stepsOutsideGlobsMessage({
    path: 'varar/loan.md',
    called: ['/p/src/varar/loan.steps.ts?v=1'],
    stepFiles: ['/p/src/varar/loan.steps.ts'],
    stepGlobs: ['src/varar/**/*.steps.ts'],
    cwd: '/p',
  })
  expect(message).toBeUndefined()
})

test('a failed image comparison writes its artifacts where the run result says they are', async () => {
  const root = mkdtempSync(join(tmpdir(), 'varar-artifacts-'))
  const bytes = new Uint8Array([1, 2, 3])
  const seen: string[] = []
  comparator('image/png', (expected) => {
    seen.push(expected.uri)
    return { actual: 'not it', artifacts: [{ role: 'actual', mediaType: 'image/png', bytes }] }
  })
  const { sensor } = steps()
  sensor('It looks like this:', () => 'an image')
  const source = 'It looks like this:\n\n![x](shot.png)\n'
  const examples = collectVararExamples('varar/look.md', source, {
    reporter: { diagnostic: () => {} },
    root,
  })
  const { ctx, meta } = fakeCtx()
  const error: Error = await vararTestBody(
    examples,
    0,
    'It looks like this:',
    'varar/look.md',
  )(ctx).then(
    () => {
      throw new Error('expected the example to fail')
    },
    (e: Error) => e,
  )
  const path = '.varar/artifacts/varar/look.md/3-actual.png'
  expect(seen).toEqual([pathToFileURL(join(root, 'varar/shot.png')).href])
  expect(new Uint8Array(readFileSync(join(root, path)))).toEqual(bytes)
  expect(meta.vararResult).toMatchObject({
    failure: { cells: [{ artifacts: [{ role: 'actual', mediaType: 'image/png', path }] }] },
  })
  expect(error.message).toBe(`image: expected shot.png but was not it\n  ${path}`)
  rmSync(root, { recursive: true })
})
