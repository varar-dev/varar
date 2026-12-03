import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { runRename } from '../src/rename.ts'

let dir: string

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'varar-rename-')))
  writeFileSync(
    join(dir, 'varar.config.json'),
    '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
  )
  writeFileSync(join(dir, 'a.steps.ts'), `stimulus('I greet {string}', () => {})\n`)
  writeFileSync(join(dir, 'a.md'), '# A\n\nGiven I greet "world"\n')
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

async function rename(
  from?: string,
  to?: string,
  flags: { dryRun?: boolean; json?: boolean } = {},
) {
  const out: string[] = []
  const err: string[] = []
  const { exitCode } = await runRename({
    cwd: dir,
    from,
    to,
    dryRun: flags.dryRun ?? false,
    json: flags.json ?? false,
    writeStdout: (s) => out.push(s),
    writeStderr: (s) => err.push(s),
  })
  return { exitCode, stdout: out.join(''), stderr: err.join('') }
}

test('renames the expression and every sentence it matches', async () => {
  const r = await rename('I greet {string}', 'I welcome {string}')
  expect(r).toEqual({
    exitCode: 0,
    stdout:
      'a.steps.ts:1:11  I greet {string}  →  I welcome {string}\n' +
      'a.md:3:7  I greet "world"  →  I welcome "world"\n' +
      '2 edit(s) in 2 file(s)\n',
    stderr: '',
  })
  expect(readFileSync(join(dir, 'a.steps.ts'), 'utf8')).toBe(
    `stimulus('I welcome {string}', () => {})\n`,
  )
  expect(readFileSync(join(dir, 'a.md'), 'utf8')).toBe('# A\n\nGiven I welcome "world"\n')
})

test('--dry-run shows the edits and writes nothing', async () => {
  const r = await rename('I greet {string}', 'I welcome {string}', { dryRun: true })
  expect(r.exitCode).toBe(0)
  expect(r.stdout).toContain('2 edit(s) — dry run, nothing written')
  expect(readFileSync(join(dir, 'a.md'), 'utf8')).toBe('# A\n\nGiven I greet "world"\n')
})

test('--json reports the edits for a tool to read', async () => {
  const r = await rename('I greet {string}', 'I welcome {string}', { dryRun: true, json: true })
  expect(JSON.parse(r.stdout)).toEqual({
    ok: true,
    dryRun: true,
    edits: [
      {
        path: 'a.steps.ts',
        line: 1,
        col: 11,
        oldText: 'I greet {string}',
        newText: 'I welcome {string}',
      },
      { path: 'a.md', line: 3, col: 7, oldText: 'I greet "world"', newText: 'I welcome "world"' },
    ],
    written: [],
  })
})

test('an expression no step definition has changes nothing and fails', async () => {
  const r = await rename('I wave', 'I welcome {string}')
  expect(r).toEqual({
    exitCode: 1,
    stdout: '',
    stderr: 'varar: No step definition has the expression "I wave".\n',
  })
})

test('a rename the engine refuses changes nothing and says why', async () => {
  const r = await rename('I greet {string}', 'I greet {string} {int} times', { json: true })
  expect(r.exitCode).toBe(1)
  expect(JSON.parse(r.stdout).error).toContain('adds {int}')
  expect(readFileSync(join(dir, 'a.md'), 'utf8')).toBe('# A\n\nGiven I greet "world"\n')
})

test('missing expressions print usage', async () => {
  const r = await rename('I greet {string}')
  expect(r.exitCode).toBe(2)
  expect(r.stderr).toContain('Usage: varar rename')
})
