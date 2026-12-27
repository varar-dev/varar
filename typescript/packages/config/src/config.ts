import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DEFAULT_DIAGNOSTIC_LEVELS, type DiagnosticLevel, type DiagnosticLevels } from '@varar/core'
import type { Config, Globs, ParsedConfig, Selector } from './config-types.ts'

const EMPTY_PARSED: ParsedConfig = {
  // No default docs OR steps globs: a repo must declare both explicitly.
  // (The old TS-only `**/*.steps.ts` steps default died with the TS-only
  // format — varar.config.json is shared with the Python/Java/Kotlin ports.)
  docs: { include: [], exclude: [] },
  steps: [],
  snippets: {},
  groups: {},
  diagnostics: {},
}

const KNOWN_KEYS = new Set(['$schema', 'docs', 'steps', 'snippets', 'groups', 'diagnostics'])
const KNOWN_DOCS_KEYS = new Set(['include', 'exclude'])

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function stringArray(value: unknown, key: string, sourcePath: string): ReadonlyArray<string> {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
    throw new Error(`${sourcePath}: "${key}" must be an array of strings`)
  }
  return value
}

// A group name and a tag name share one spelling (ADR 0020).
const NAME_RE = /^[a-z0-9][a-z0-9-]*$/

const SELECTOR_KEYS: Readonly<Record<Selector['select'], ReadonlyArray<string>>> = {
  glob: ['select', 'include', 'exclude'],
  file: ['select', 'path'],
  tag: ['select', 'tags'],
}

function parseGroups(value: unknown, sourcePath: string): Readonly<Record<string, Selector>> {
  if (value === undefined || value === null) return {}
  if (!isRecord(value)) throw new Error(`${sourcePath}: "groups" must be an object`)
  const groups: Record<string, Selector> = {}
  for (const [name, raw] of Object.entries(value)) {
    const where = `groups.${name}`
    if (!NAME_RE.test(name)) {
      throw new Error(
        `${sourcePath}: group name "${name}" must be lower-case letters, digits and hyphens, not starting with a hyphen`,
      )
    }
    if (!isRecord(raw)) throw new Error(`${sourcePath}: "${where}" must be an object`)
    const select = raw.select
    if (select !== 'glob' && select !== 'file' && select !== 'tag') {
      throw new Error(`${sourcePath}: "${where}.select" must be one of glob, file, tag`)
    }
    const known = SELECTOR_KEYS[select]
    for (const key of Object.keys(raw)) {
      if (!known.includes(key)) {
        throw new Error(
          `${sourcePath}: unknown key "${where}.${key}" (known for ${select}: ${known.slice(1).join(', ')})`,
        )
      }
    }
    if (select === 'glob') {
      if (raw.include === undefined || raw.include === null) {
        throw new Error(`${sourcePath}: "${where}.include" is required`)
      }
      groups[name] = {
        select,
        include: stringArray(raw.include, `${where}.include`, sourcePath),
        exclude: stringArray(raw.exclude, `${where}.exclude`, sourcePath),
      }
    } else if (select === 'file') {
      if (typeof raw.path !== 'string' || raw.path === '') {
        throw new Error(`${sourcePath}: "${where}.path" must be a non-empty string`)
      }
      groups[name] = { select, path: raw.path }
    } else {
      if (raw.tags === undefined || raw.tags === null) {
        throw new Error(`${sourcePath}: "${where}.tags" is required`)
      }
      const tags = stringArray(raw.tags, `${where}.tags`, sourcePath)
      for (const tag of tags) {
        if (!NAME_RE.test(tag)) {
          throw new Error(
            `${sourcePath}: tag "${tag}" in "${where}.tags" must be lower-case letters, digits and hyphens, not starting with a hyphen`,
          )
        }
      }
      groups[name] = { select, tags }
    }
  }
  return groups
}

const LEVELS: ReadonlyArray<DiagnosticLevel> = ['off', 'warn', 'error']

// `diagnostics` maps a configurable diagnostic's code to its level. A code
// that is not configurable, or a level that is not one of the three, fails:
// a typo here would otherwise leave the default in force unnoticed.
function parseDiagnostics(value: unknown, sourcePath: string): DiagnosticLevels {
  if (value === undefined || value === null) return {}
  if (!isRecord(value)) throw new Error(`${sourcePath}: "diagnostics" must be an object`)
  const known = Object.keys(DEFAULT_DIAGNOSTIC_LEVELS)
  const levels: Record<string, DiagnosticLevel> = {}
  for (const [code, level] of Object.entries(value)) {
    if (!known.includes(code)) {
      throw new Error(
        `${sourcePath}: unknown key "diagnostics.${code}" (known: ${known.join(', ')})`,
      )
    }
    if (!LEVELS.some((l) => l === level)) {
      throw new Error(`${sourcePath}: "diagnostics.${code}" must be one of off, warn, error`)
    }
    levels[code] = level as DiagnosticLevel
  }
  return levels
}

// Pure. Parses the varar.config.json TEXT (no filesystem) so the conformance
// harness and loadConfig share one implementation. Fails loudly — a
// typo'd config that silently discovers nothing is the failure mode this
// refuses (see the design spec's error-handling section).
export function parseConfig(jsonText: string, sourcePath: string): ParsedConfig {
  let data: unknown
  try {
    data = JSON.parse(jsonText)
  } catch (e) {
    throw new Error(`${sourcePath}: invalid JSON: ${(e as Error).message}`)
  }
  if (!isRecord(data)) throw new Error(`${sourcePath}: top level must be an object`)
  for (const key of Object.keys(data)) {
    if (!KNOWN_KEYS.has(key)) {
      throw new Error(
        `${sourcePath}: unknown key "${key}" (known keys: docs, steps, snippets, groups, diagnostics)`,
      )
    }
  }
  let docs: Globs = EMPTY_PARSED.docs
  if (data.docs !== undefined && data.docs !== null) {
    if (!isRecord(data.docs)) throw new Error(`${sourcePath}: "docs" must be an object`)
    for (const key of Object.keys(data.docs)) {
      if (!KNOWN_DOCS_KEYS.has(key)) {
        throw new Error(`${sourcePath}: unknown key "docs.${key}" (known: include, exclude)`)
      }
    }
    docs = {
      include: stringArray(data.docs.include, 'docs.include', sourcePath),
      exclude: stringArray(data.docs.exclude, 'docs.exclude', sourcePath),
    }
  }
  let snippets: Readonly<Record<string, string>> = {}
  if (data.snippets !== undefined && data.snippets !== null) {
    if (
      !isRecord(data.snippets) ||
      !Object.values(data.snippets).every((v) => typeof v === 'string')
    ) {
      throw new Error(`${sourcePath}: "snippets" must be an object of strings`)
    }
    snippets = data.snippets as Record<string, string>
  }
  return {
    docs,
    steps: stringArray(data.steps, 'steps', sourcePath),
    snippets,
    groups: parseGroups(data.groups, sourcePath),
    diagnostics: parseDiagnostics(data.diagnostics, sourcePath),
  }
}

export async function loadConfig(cwd: string): Promise<Config> {
  const path = resolve(cwd, 'varar.config.json')
  const parsed = existsSync(path) ? parseConfig(readFileSync(path, 'utf8'), path) : EMPTY_PARSED
  return {
    docs: parsed.docs,
    steps: parsed.steps,
    snippets: parsed.snippets,
    groups: parsed.groups,
    diagnostics: parsed.diagnostics,
  }
}
