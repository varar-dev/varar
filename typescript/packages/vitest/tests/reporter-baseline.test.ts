import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type OathBaseline, parseLockFile, stringifyLockFile } from '@varar/core'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { VararResultsReporter } from '../src/reporter.ts'

// The reporter is the TypeScript port's baseline writer (ADR 0002). These cover
// the paths the adapter smoke contract cannot reach from outside: what a run
// does to a lock entry whose oath the docs globs no longer match.

const OATH = 'varar/a.md'
const baseline: OathBaseline = { paragraphs: ['A'] }

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'varar-reporter-'))
  writeFileSync(
    join(dir, 'varar.config.json'),
    JSON.stringify({ docs: { include: ['varar/**/*.md'], exclude: [] }, steps: [] }),
  )
  mkdirSync(join(dir, 'varar'), { recursive: true })
  writeFileSync(join(dir, OATH), '# A\n\nsomething happens\n')
  writeFileSync(
    join(dir, 'varar.lock'),
    stringifyLockFile({ version: 3, oaths: { [OATH]: baseline, 'gone.md': baseline } }),
  )
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  delete process.env.VARAR_UPDATE
})

function run(
  writeStderr: (s: string) => void = () => {},
  meta: Record<string, unknown> = {},
): Promise<void> {
  const modules = [
    {
      moduleId: join(dir, OATH),
      meta: () => ({ vararBaseline: baseline, ...meta }),
      children: {
        allTests: () => [
          { meta: () => ({ vararResult: { name: 'A', status: 'passed', lines: [3] } }) },
        ],
      },
    },
  ]
  // The fakes are the structural slice of vitest's TestModule the reporter reads.
  return new VararResultsReporter({ cwd: dir, writeStderr }).onTestRunEnd(
    modules as unknown as Parameters<VararResultsReporter['onTestRunEnd']>[0],
  )
}

function lock(): Record<string, unknown> {
  return parseLockFile(readFileSync(join(dir, 'varar.lock'), 'utf8'))?.oaths ?? {}
}

test('a plain run reports a stale baseline path but does not delete it', async () => {
  const err: string[] = []
  await run((s) => err.push(s))
  // stringifyLockFile sorts, so the committed bytes never depend on write order.
  expect(Object.keys(lock())).toEqual(['gone.md', OATH])
  expect(err.join('')).toContain('gone.md')
  expect(err.join('')).toContain('VARAR_UPDATE=1')
})

test('VARAR_UPDATE=1 prunes a baseline path the docs globs no longer match', async () => {
  process.env.VARAR_UPDATE = '1'
  const err: string[] = []
  await run((s) => err.push(s))
  expect(Object.keys(lock())).toEqual([OATH])
  expect(err.join('')).toContain('pruned gone.md')
})

test('writeBaseline: false leaves the lock alone entirely', async () => {
  const before = readFileSync(join(dir, 'varar.lock'), 'utf8')
  await new VararResultsReporter({ cwd: dir, writeBaseline: false }).onTestRunEnd([
    {
      moduleId: join(dir, OATH),
      meta: () => ({ vararBaseline: baseline }),
      children: {
        allTests: () => [
          { meta: () => ({ vararResult: { name: 'A', status: 'passed', lines: [3] } }) },
        ],
      },
    },
  ] as unknown as Parameters<VararResultsReporter['onTestRunEnd']>[0])
  expect(readFileSync(join(dir, 'varar.lock'), 'utf8')).toBe(before)
})

// ADR 0017: a project still on varar.lock.json is migrated by its first run —
// the baseline is read from the legacy file, written to varar.lock, and the
// legacy file is deleted, leaving exactly one baseline.
test('a run migrates a version 2 varar.lock.json to varar.lock', async () => {
  rmSync(join(dir, 'varar.lock'))
  writeFileSync(
    join(dir, 'varar.lock.json'),
    JSON.stringify({
      version: 2,
      oaths: { 'gone.md': { sourceHash: 'h', examples: [{ name: 'Gone', line: 1 }] } },
    }),
  )
  await run()
  expect(existsSync(join(dir, 'varar.lock.json'))).toBe(false)
  // The legacy entry survives the migration (a plain run never prunes).
  expect(lock()).toEqual({ 'gone.md': { paragraphs: ['Gone'] }, [OATH]: baseline })
})

// #120: a paragraph that newly became an example is named when the lock is
// rewritten — the moment an accidental one is cheap to undo.
test('writing the lock names each paragraph that became an example', async () => {
  const err: string[] = []
  await run((s) => err.push(s), {
    vararNewExamples: [{ text: 'When the payment is captured, each owner is paid', line: 1 }],
  })
  expect(err.join('')).toContain(
    'varar: varar/a.md:1 became an example: "When the payment is captured, each owner is paid"',
  )
})

test('no notice when nothing became an example', async () => {
  const err: string[] = []
  await run((s) => err.push(s))
  expect(err.join('')).not.toContain('became an example')
})
