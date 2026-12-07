import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { parseTarget, runGroup } from '../src/group.ts'

let dir: string

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'varar-group-')))
  writeFileSync(
    join(dir, 'varar.config.json'),
    `${JSON.stringify({
      docs: { include: ['**/*.md'], exclude: [] },
      steps: ['**/*.steps.ts'],
      groups: {
        smoke: { select: 'file', path: 'groups/smoke.txt' },
        fast: { select: 'tag', tags: ['fast'] },
      },
    })}\n`,
  )
  writeFileSync(join(dir, 'a.steps.ts'), `stimulus('I greet {string}', () => {})\n`)
  writeFileSync(join(dir, 'a.md'), '# A\n\nI greet "world"\n\n---\n\nI greet "moon"\n')
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

async function group(args: ReadonlyArray<string>, json = false) {
  const out: string[] = []
  const err: string[] = []
  const { exitCode } = await runGroup({
    cwd: dir,
    args,
    json,
    writeStdout: (s) => out.push(s),
    writeStderr: (s) => err.push(s),
  })
  return { exitCode, stdout: out.join(''), stderr: err.join('') }
}

const smoke = () => readFileSync(join(dir, 'groups/smoke.txt'), 'utf8')

test('adds the example at a line, creating the selection file', async () => {
  const r = await group(['add', 'smoke', 'a.md:7'])
  expect(r).toEqual({
    exitCode: 0,
    stdout: 'groups/smoke.txt: added a.md  I greet "moon"\n',
    stderr: '',
  })
  expect(smoke()).toBe('a.md\tI greet "moon"\n')
})

test('adds a whole oath when no line is given', async () => {
  expect((await group(['add', 'smoke', 'a.md'])).exitCode).toBe(0)
  expect(smoke()).toBe('a.md\n')
})

test('adding twice changes nothing', async () => {
  await group(['add', 'smoke', 'a.md:3'])
  const r = await group(['add', 'smoke', 'a.md:3'], true)
  expect(JSON.parse(r.stdout)).toEqual({
    ok: true,
    file: 'groups/smoke.txt',
    line: 'a.md\tI greet "world"',
    changed: false,
  })
  expect(smoke()).toBe('a.md\tI greet "world"\n')
})

test('refuses a line outside every example', async () => {
  const r = await group(['add', 'smoke', 'a.md:1'])
  expect(r).toEqual({ exitCode: 1, stdout: '', stderr: 'varar: a.md:1 is not in an example.\n' })
  expect(existsSync(join(dir, 'groups/smoke.txt'))).toBe(false)
})

test('refuses a group that does not select by file', async () => {
  const r = await group(['add', 'fast', 'a.md:3'])
  expect(r.exitCode).toBe(1)
  expect(r.stderr).toContain('Group "fast" selects by tag')
})

test('refuses an undeclared group, naming the declared ones', async () => {
  const r = await group(['add', 'nope', 'a.md:3'])
  expect(r.stderr).toBe('varar: No group "nope" in varar.config.json (declared: smoke, fast).\n')
})

test('prints usage without a group and a target', async () => {
  expect((await group(['add', 'smoke'])).exitCode).toBe(2)
  expect((await group([])).stderr).toContain('Usage: varar group add')
})

test('parseTarget reads a trailing line number only', () => {
  expect(parseTarget('varar/a.md:12')).toEqual({ path: 'varar/a.md', line: 12 })
  expect(parseTarget('varar/a.md')).toEqual({ path: 'varar/a.md', line: undefined })
  expect(parseTarget('C:\\x\\a.md')).toEqual({ path: 'C:\\x\\a.md', line: undefined })
})
