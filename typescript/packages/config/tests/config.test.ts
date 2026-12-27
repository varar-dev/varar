import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { loadConfig, parseConfig } from '../src/config.ts'
import { findFiles } from '../src/find-files.ts'

test('parseConfig reads all keys', () => {
  const parsed = parseConfig(
    `{
      "docs": { "include": ["oaths/**/*.md"], "exclude": ["oaths/wip/**"] },
      "steps": ["**/*.steps.ts"],
      "snippets": { "typescript": "T" }
    }`,
    'varar.config.json',
  )
  expect(parsed).toEqual({
    docs: { include: ['oaths/**/*.md'], exclude: ['oaths/wip/**'] },
    steps: ['**/*.steps.ts'],
    snippets: { typescript: 'T' },
    groups: {},
    diagnostics: {},
  })
})

test('all keys are optional and default to empty; $schema is ignored', () => {
  const parsed = parseConfig('{ "$schema": "https://x/y.json" }', 'varar.config.json')
  expect(parsed).toEqual({
    docs: { include: [], exclude: [] },
    steps: [],
    snippets: {},
    groups: {},
    diagnostics: {},
  })
})

test('null values are treated as absent, not errors', () => {
  const parsed = parseConfig(
    '{ "docs": { "include": null, "exclude": null }, "steps": null, "snippets": null }',
    'varar.config.json',
  )
  expect(parsed).toEqual({
    docs: { include: [], exclude: [] },
    steps: [],
    snippets: {},
    groups: {},
    diagnostics: {},
  })
})

test('malformed JSON throws with the source path in the message', () => {
  expect(() => parseConfig('{ nope', '/w/varar.config.json')).toThrowError(
    /^\/w\/varar\.config\.json/,
  )
})

test('an unknown top-level key throws (migration tripwire for the old "vars" key)', () => {
  expect(() => parseConfig('{ "vars": {} }', 'varar.config.json')).toThrowError(
    /unknown key.*"vars"/i,
  )
})

test('a wrong-typed value throws naming the key', () => {
  expect(() => parseConfig('{ "steps": "x" }', 'varar.config.json')).toThrowError(/steps/)
  expect(() => parseConfig('{ "docs": [] }', 'varar.config.json')).toThrowError(/docs/)
  expect(() =>
    parseConfig('{ "snippets": { "typescript": 1 } }', 'varar.config.json'),
  ).toThrowError(/snippets/)
})

test('loadConfig reads docs/steps/snippets', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'varar-cfg-'))
  try {
    writeFileSync(join(dir, 'varar.config.json'), '{ "docs": { "include": ["**/*.md"] } }\n')
    const cfg = await loadConfig(dir)
    expect(cfg.docs).toEqual({ include: ['**/*.md'], exclude: [] })
    expect(cfg.steps).toEqual([])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('missing varar.config.json yields the empty config (no default steps glob)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'varar-cfg-none-'))
  try {
    const cfg = await loadConfig(dir)
    expect(cfg.docs).toEqual({ include: [], exclude: [] })
    expect(cfg.steps).toEqual([])
    expect(cfg.snippets).toEqual({})
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('findFiles resolves include globs to absolute paths', () => {
  const dir = mkdtempSync(join(tmpdir(), 'varar-config-find-'))
  try {
    writeFileSync(join(dir, 'a.md'), '# Oath A\n')
    writeFileSync(join(dir, 'b.md'), '# Oath B\n')
    const files = findFiles(dir, ['*.md'])
    expect(files).toHaveLength(2)
    expect(files.every((f) => f.startsWith(dir))).toBe(true)
    expect(files.map((f) => f.split('/').at(-1)).sort()).toEqual(['a.md', 'b.md'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('findFiles respects exclude globs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'varar-config-find-excl-'))
  try {
    writeFileSync(join(dir, 'a.md'), '# Oath A\n')
    writeFileSync(join(dir, 'wip.md'), '# WIP\n')
    const files = findFiles(dir, ['*.md'], ['wip.md'])
    expect(files).toHaveLength(1)
    expect(files[0]).toMatch(/a\.md$/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('groups: each selector is read; a wrong one throws naming the group', () => {
  const cfg = parseConfig(
    JSON.stringify({
      groups: {
        sql: { select: 'glob', include: ['varar/sql/**'] },
        browser: { select: 'file', path: 'varar/browser.select' },
        smoke: { select: 'tag', tags: ['smoke'] },
      },
    }),
    'varar.config.json',
  )
  expect(cfg.groups).toEqual({
    sql: { select: 'glob', include: ['varar/sql/**'], exclude: [] },
    browser: { select: 'file', path: 'varar/browser.select' },
    smoke: { select: 'tag', tags: ['smoke'] },
  })
  expect(() =>
    parseConfig('{ "groups": { "x": { "select": "regex" } } }', 'varar.config.json'),
  ).toThrowError(/groups\.x\.select/)
  expect(() =>
    parseConfig('{ "groups": { "X": { "select": "tag", "tags": [] } } }', 'varar.config.json'),
  ).toThrowError(/group name "X"/)
})

test('diagnostics: a level per configurable code; an unknown code or level throws', () => {
  const read = (diagnostics: string) =>
    parseConfig(`{ "diagnostics": ${diagnostics} }`, 'varar.config.json').diagnostics
  expect(read('{ "example-without-sensor": "error" }')).toEqual({
    'example-without-sensor': 'error',
  })
  expect(read('{}')).toEqual({})
  expect(read('null')).toEqual({})
  expect(() => read('{ "example-without-sensors": "error" }')).toThrowError(
    /unknown key "diagnostics\.example-without-sensors" \(known: example-without-sensor\)/,
  )
  expect(() => read('{ "example-without-sensor": "strict" }')).toThrowError(
    /"diagnostics\.example-without-sensor" must be one of off, warn, error/,
  )
  expect(() => read('["example-without-sensor"]')).toThrowError(/"diagnostics" must be an object/)
})
