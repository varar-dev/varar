import { expect, test } from 'vitest'
import { collectExamples, type ExecutePorts } from '../src/execute.ts'
import { parse } from '../src/parse.ts'
import { plan } from '../src/plan.ts'
import { emptyWorkspace } from '../src/reference.ts'
import { addStep, createRegistry, type Registry } from '../src/registry.ts'
import { isReleaseError, readReleaseFailures } from '../src/release.ts'

// ADR 0021: the core calls releaseContext once per created state, after the
// last step, whatever happened, step files last created first.

type Call = { readonly file: string; readonly state: unknown; readonly failure: unknown }

function step(
  r: Registry,
  expression: string,
  file: string,
  handler: (...args: unknown[]) => unknown,
  kind: 'stimulus' | 'sensor' = 'stimulus',
): Registry {
  return addStep(r, {
    expression,
    expressionSourceFile: file,
    expressionSourceLine: 1,
    kind,
    handler,
  })
}

async function runOne(
  source: string,
  registry: Registry,
  ports: Pick<ExecutePorts, 'createContext' | 'releaseContext'>,
): Promise<unknown> {
  const p = plan(parse('x.md', source), registry, emptyWorkspace())
  const [example] = collectExamples(p, { reporter: { diagnostic: () => {} }, ...ports })
  try {
    await example?.run()
    return undefined
  } catch (e) {
    return e
  }
}

function recorder(errors: Record<string, unknown> = {}) {
  const calls: Call[] = []
  return {
    calls,
    releaseContext: (file: string, state: unknown, failure: unknown) => {
      calls.push({ file, state, failure })
      return errors[file] === undefined ? [] : [errors[file]]
    },
  }
}

test('a passing example releases each created state, last created first, with no failure', async () => {
  let r = createRegistry()
  r = step(r, 'a', 'a.ts', () => {})
  r = step(r, 'b', 'b.ts', () => {})
  const rec = recorder()
  const err = await runOne('# X\n\na. b.\n', r, {
    createContext: (file) => ({ file }),
    releaseContext: rec.releaseContext,
  })
  expect(err).toBeUndefined()
  expect(rec.calls).toEqual([
    { file: 'b.ts', state: { file: 'b.ts' }, failure: undefined },
    { file: 'a.ts', state: { file: 'a.ts' }, failure: undefined },
  ])
})

test('a step file whose steps did not run is never created, so never released', async () => {
  let r = createRegistry()
  r = step(r, 'a', 'a.ts', () => {
    throw new Error('boom')
  })
  r = step(r, 'b', 'b.ts', () => {})
  const rec = recorder()
  await runOne('# X\n\na. b.\n', r, { releaseContext: rec.releaseContext })
  expect(rec.calls.map((c) => c.file)).toEqual(['a.ts'])
})

test('release sees the failure, and receives the state the last stimulus returned', async () => {
  let r = createRegistry()
  r = step(r, 'replace', 'a.ts', () => ({ n: 2 }))
  r = step(r, 'fail', 'a.ts', () => {
    throw new Error('boom')
  })
  const rec = recorder()
  const err = await runOne('# X\n\nreplace. fail.\n', r, {
    createContext: () => ({ n: 1 }),
    releaseContext: rec.releaseContext,
  })
  expect((err as Error).message).toBe('boom')
  expect(rec.calls).toEqual([{ file: 'a.ts', state: { n: 2 }, failure: err }])
})

test('a factory that throws fails its step, and its step file is still released', async () => {
  const r = step(createRegistry(), 'a', 'a.ts', () => {})
  const rec = recorder()
  const err = await runOne('# X\n\na.\n', r, {
    createContext: () => {
      throw new Error('factory failed')
    },
    releaseContext: rec.releaseContext,
  })
  expect((err as Error).message).toBe('factory failed')
  expect(rec.calls).toEqual([{ file: 'a.ts', state: undefined, failure: err }])
})

test('an example whose expected failure happened passed, so release sees no failure', async () => {
  const r = step(createRegistry(), 'fail', 'a.ts', () => {
    throw new Error('boom')
  })
  const rec = recorder()
  const err = await runOne('# X\n\nfail.\n\n```error\nboom\n```\n', r, {
    releaseContext: rec.releaseContext,
  })
  expect(err).toBeUndefined()
  expect(rec.calls).toEqual([{ file: 'a.ts', state: {}, failure: undefined }])
})

test('a release error fails a passing example with a ReleaseError holding every error', async () => {
  let r = createRegistry()
  r = step(r, 'a', 'a.ts', () => {})
  r = step(r, 'b', 'b.ts', () => {})
  const a = new Error('a jammed')
  const b = new Error('b jammed')
  const err = await runOne('# X\n\na. b.\n', r, recorder({ 'a.ts': a, 'b.ts': b }))
  expect(isReleaseError(err)).toBe(true)
  expect(readReleaseFailures(err)).toEqual([b, a])
  expect((err as Error).message).toContain('b jammed')
  expect((err as Error).message).toContain('a jammed')
})

test("a release error rides beside a failed example's own failure, never replacing it", async () => {
  const r = step(createRegistry(), 'fail', 'a.ts', () => {
    throw new Error('boom')
  })
  const jam = new Error('jammed')
  const err = await runOne('# X\n\nfail.\n', r, {
    releaseContext: () => {
      throw jam
    },
  })
  expect((err as Error).message).toBe('boom')
  expect(readReleaseFailures(err)).toEqual([jam])
})
