#!/usr/bin/env node
// Keeps the Claude Code plugin in lockstep with the release it belongs to.
//
//   node agents/plugin-version.mjs stamp <version>   (release/stamp.sh)
//   node agents/plugin-version.mjs check             (make agents)
//
// Users install the plugin from the release tag the marketplace names, never
// from main, so the language server and MCP server it pins by npm version are
// always published. Every one of those versions moves together, and `check`
// fails when one was left behind or the setup skill lost an example project.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PLUGIN = 'agents/claude/varar'

// Each place a version is written, as [file, pattern capturing the version].
const PINS = [
  [`${PLUGIN}/.claude-plugin/plugin.json`, /"version": "([^"]*)"/],
  [`${PLUGIN}/.lsp.json`, /@varar\/server@([^"]*)"/],
  [`${PLUGIN}/.mcp.json`, /@varar\/server@([^"]*)"/],
  ['.claude-plugin/marketplace.json', /"ref": "v([^"]*)"/],
]

const read = (file) => readFileSync(join(ROOT, file), 'utf8')

function stamp(version) {
  for (const [file, pattern] of PINS) {
    const before = read(file)
    const match = pattern.exec(before)
    if (!match) throw new Error(`${file}: no version matching ${pattern}`)
    const after = before.replace(match[0], match[0].replace(match[1], version))
    if (after !== before) writeFileSync(join(ROOT, file), after)
  }
}

function check() {
  const problems = []
  const expected = JSON.parse(read('typescript/packages/server/package.json')).version
  for (const [file, pattern] of PINS) {
    const found = pattern.exec(read(file))?.[1]
    if (found !== expected) {
      problems.push(`${file}: version ${found ?? '(none)'}, expected ${expected} (run release/stamp.sh)`)
    }
  }
  const setup = read(`${PLUGIN}/skills/varar-setup/SKILL.md`)
  for (const entry of readdirSync(join(ROOT, 'examples'), { withFileTypes: true })) {
    if (entry.isDirectory() && !entry.name.startsWith('.') && !setup.includes(`\`${entry.name}\``)) {
      problems.push(`${PLUGIN}/skills/varar-setup/SKILL.md: no row for example project ${entry.name}`)
    }
  }
  for (const lang of JSON.parse(read('languages.json'))) {
    if (lang.scaffold && !setup.includes(lang.scaffold.code)) {
      problems.push(`${PLUGIN}/skills/varar-setup/SKILL.md: missing ${lang.label}'s scaffold command "${lang.scaffold.code}"`)
    }
  }
  problems.push(...portableSkillProblems())
  if (problems.length > 0) {
    for (const p of problems) console.error(p)
    process.exit(1)
  }
  console.log(
    `plugin pinned to ${expected}; setup skill covers every example project; skills follow the Agent Skills spec`,
  )
}

// The skills also install into Codex, OpenCode, Cursor, Pi, … through
// `npx skills add`, so they must stay within the Agent Skills spec
// (agentskills.io/specification), which the reference validator enforces: only
// these frontmatter fields, a name that is the directory's, a bounded
// description. A Claude-only field (argument-hint, say) fails it.
const SPEC_FIELDS = new Set(['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools'])

function portableSkillProblems() {
  const problems = []
  const skills = join(PLUGIN, 'skills')
  for (const dir of readdirSync(join(ROOT, skills))) {
    const file = `${skills}/${dir}/SKILL.md`
    const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(read(file))?.[1]
    if (frontmatter === undefined) {
      problems.push(`${file}: no frontmatter`)
      continue
    }
    const fields = Object.fromEntries(
      frontmatter
        .split('\n')
        .filter((line) => /^[a-z-]+:/.test(line))
        .map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1).trim()]),
    )
    for (const key of Object.keys(fields)) {
      if (!SPEC_FIELDS.has(key)) problems.push(`${file}: frontmatter field "${key}" is not in the Agent Skills spec`)
    }
    if (fields.name !== dir) problems.push(`${file}: name "${fields.name}" must be the directory name "${dir}"`)
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(dir) || dir.length > 64) problems.push(`${file}: invalid skill name`)
    const length = fields.description?.length ?? 0
    if (length < 1 || length > 1024) problems.push(`${file}: description is ${length} characters, must be 1–1024`)
  }
  return problems
}

const [command, version] = process.argv.slice(2)
if (command === 'stamp' && version) stamp(version)
else if (command === 'check') check()
else {
  console.error('usage: plugin-version.mjs stamp <version> | check')
  process.exit(2)
}
