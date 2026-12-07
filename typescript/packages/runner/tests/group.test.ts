import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { groupFromEnv, resolveGroup, selectionFileShare, strayLines } from '../src/group.ts'
import { resultFilePath } from '../src/results.ts'

test('VARAR_GROUP unset or empty picks no group', () => {
  expect(groupFromEnv({})).toBeUndefined()
  expect(groupFromEnv({ VARAR_GROUP: '' })).toBeUndefined()
  expect(groupFromEnv({ VARAR_GROUP: 'browser' })).toBe('browser')
})

test('an undeclared group names the declared ones', () => {
  expect(() => resolveGroup('/x', { groups: {} }, 'nope', [])).toThrowError(
    'VARAR_GROUP=nope names no group in varar.config.json (it declares no groups)',
  )
  expect(() =>
    resolveGroup(
      '/x',
      {
        groups: {
          sql: { select: 'tag', tags: ['a'] },
          browser: { select: 'tag', tags: ['b'] },
        },
      },
      'nope',
      [],
    ),
  ).toThrowError('VARAR_GROUP=nope names no group in varar.config.json (declared: browser, sql)')
})

test('a glob group selects only discovered oaths its globs match', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'varar-group-'))
  mkdirSync(join(cwd, 'varar', 'sql'), { recursive: true })
  writeFileSync(join(cwd, 'varar', 'sql', 'a.md'), '')
  writeFileSync(join(cwd, 'varar', 'sql', 'wip.md'), '')
  writeFileSync(join(cwd, 'varar', 'b.md'), '')
  const selector = resolveGroup(
    cwd,
    { groups: { sql: { select: 'glob', include: ['varar/sql/**'], exclude: [] } } },
    'sql',
    ['varar/sql/a.md', 'varar/b.md'],
  )
  expect(selector).toEqual({ select: 'glob', oathPaths: ['varar/sql/a.md'] })
})

test('a file group reads its selection file, and a missing one is an error', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'varar-group-'))
  writeFileSync(join(cwd, 'b.select'), 'varar/a.md\n')
  expect(
    resolveGroup(cwd, { groups: { browser: { select: 'file', path: 'b.select' } } }, 'browser', []),
  ).toEqual({ select: 'file', path: 'b.select', text: 'varar/a.md\n' })
  expect(() =>
    resolveGroup(cwd, { groups: { x: { select: 'file', path: 'gone.select' } } }, 'x', []),
  ).toThrowError('gone.select: the selection file of group "x" does not exist')
})

test("an oath's share of a selection file keeps its own lines, at their line numbers", () => {
  const text = '# c\nvarar/a.md\tA\nvarar/b.md\nvarar/gone.md\n'
  expect(selectionFileShare(text, 'varar/a.md')).toBe('\nvarar/a.md\tA\n\n\n')
  expect(strayLines(text, ['varar/a.md', 'varar/b.md'])).toBe('\n\n\nvarar/gone.md\n')
})

test('a group run writes its result under .varar/<group>/', () => {
  expect(resultFilePath('varar/a.md', '/p', 'browser')).toBe('/p/.varar/browser/varar/a.md.json')
  expect(resultFilePath('varar/a.md', '/p')).toBe('/p/.varar/varar/a.md.json')
})
