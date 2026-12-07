import { expect, test } from 'vitest'
import { ExampleRun } from '../src/run-context.ts'

// ADR 0021: `use` remembers a resource implementing JavaScript's disposal
// protocol; release disposes them last first, sees the failure, and returns
// every error rather than stopping at the first.

test('use returns the resource, and release disposes sync and async resources last first', async () => {
  const log: string[] = []
  const run = new ExampleRun()
  const a = { [Symbol.dispose]: () => void log.push('a') }
  const b = { [Symbol.asyncDispose]: async () => void log.push('b') }
  expect(run.context.use(a)).toBe(a)
  expect(run.context.use(b)).toBe(b)
  expect(await run.release(undefined)).toEqual([])
  expect(log).toEqual(['b', 'a'])
})

test('failure is absent until release, then set before any resource is disposed', async () => {
  const run = new ExampleRun()
  const failure = new Error('boom')
  let seen: unknown = 'not released'
  run.context.use({
    [Symbol.dispose]: () => {
      seen = run.context.failure
    },
  })
  expect(run.context.failure).toBeUndefined()
  await run.release(failure)
  expect(seen).toBe(failure)
})

test('one failing release does not stop the others, and every error is returned', async () => {
  const log: string[] = []
  const run = new ExampleRun()
  const first = new Error('first')
  const second = new Error('second')
  run.context.use({
    [Symbol.dispose]: () => {
      log.push('a')
      throw second
    },
  })
  run.context.use({
    [Symbol.asyncDispose]: async () => {
      log.push('b')
      throw first
    },
  })
  expect(await run.release(undefined)).toEqual([first, second])
  expect(log).toEqual(['b', 'a'])
})

test('use refuses a value that cannot be released, and use after release', async () => {
  const run = new ExampleRun()
  // biome-ignore lint/suspicious/noExplicitAny: deliberately the wrong type
  expect(() => run.context.use({} as any)).toThrow(/Symbol.asyncDispose/)
  await run.release(undefined)
  expect(() => run.context.use({ [Symbol.dispose]: () => {} })).toThrow(/after/)
})

test('the run context is read-only', () => {
  const run = new ExampleRun()
  expect(() => {
    ;(run.context as { failure?: unknown }).failure = 'x'
  }).toThrow()
})

test('the run context carries the picked group, and none when no group was picked', () => {
  expect(new ExampleRun('browser').context.group).toBe('browser')
  expect('group' in new ExampleRun().context).toBe(false)
})
