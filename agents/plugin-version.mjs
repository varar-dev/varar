#!/usr/bin/env node
// Keeps the Claude Code plugins in lockstep with the release it belongs to.
//
//   node agents/plugin-version.mjs stamp <version>   (release/stamp.sh)
//   node agents/plugin-version.mjs check             (make agents)
//
// Users install a plugin from the release tag the marketplace names, never
// from main, so the language server and MCP server it pins by npm version are
// always published. Every one of those versions moves together, and `check`
// fails when one was left behind or the setup skill lost an example project.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PLUGIN = 'agents/claude/varar'
// The bridge from an Example Mapping board to oaths: skills only, no servers.
const BRIDGE = 'agents/claude/varar-example-map'
const PLUGINS = [PLUGIN, BRIDGE]

// Each place a version is written, as [file, pattern capturing the version,
// how many times it must occur]. The marketplace pins one ref per plugin.
const PINS = [
  ...PLUGINS.map((plugin) => [`${plugin}/.claude-plugin/plugin.json`, /"version": "([^"]*)"/g, 1]),
  [`${PLUGIN}/.lsp.json`, /@varar\/server@([^"]*)"/g, 1],
  [`${PLUGIN}/.mcp.json`, /@varar\/server@([^"]*)"/g, 1],
  ['.claude-plugin/marketplace.json', /"ref": "v([^"]*)"/g, PLUGINS.length],
]

const read = (file) => readFileSync(join(ROOT, file), 'utf8')

function stamp(version) {
  for (const [file, pattern, count] of PINS) {
    const before = read(file)
    const found = [...before.matchAll(pattern)].length
    if (found !== count) throw new Error(`${file}: ${found} version(s) matching ${pattern}, expected ${count}`)
    const after = before.replace(pattern, (match, old) => match.replace(old, version))
    if (after !== before) writeFileSync(join(ROOT, file), after)
  }
}

function check() {
  const problems = []
  const expected = JSON.parse(read('typescript/packages/server/package.json')).version
  for (const [file, pattern, count] of PINS) {
    const found = [...read(file).matchAll(pattern)].map((match) => match[1])
    if (found.length !== count) {
      problems.push(`${file}: ${found.length} version(s) matching ${pattern}, expected ${count}`)
    }
    for (const version of found) {
      if (version !== expected) {
        problems.push(`${file}: version ${version}, expected ${expected} (run release/stamp.sh)`)
      }
    }
  }
  const listed = JSON.parse(read('.claude-plugin/marketplace.json')).plugins.map((plugin) => plugin.source.path)
  const paths = JSON.parse(read('skills.sh.json')).paths
  for (const plugin of PLUGINS) {
    if (!listed.includes(plugin)) problems.push(`.claude-plugin/marketplace.json: no entry for ${plugin}`)
    if (!paths.includes(`./${plugin}/skills`)) problems.push(`skills.sh.json: no path for ${plugin}/skills`)
  }
  const setup = read(`${PLUGIN}/skills/varar-setup/SKILL.md`)
  for (const entry of readdirSync(join(ROOT, 'examples'), { withFileTypes: true })) {
    if (entry.isDirectory() && !entry.name.startsWith('.') && !setup.includes(`\`${entry.name}\``)) {
      problems.push(`${PLUGIN}/skills/varar-setup/SKILL.md: no row for example project ${entry.name}`)
    }
  }
  problems.push(...portableSkillProblems())
  if (problems.length > 0) {
    for (const p of problems) console.error(p)
    process.exit(1)
  }
  console.log(
    `plugins pinned to ${expected}; setup skill covers every example project; skills follow the Agent Skills spec`,
  )
}

// The skills also install into Codex, OpenCode, Cursor, Pi, … through
// `npx skills add`, so they must stay within the Agent Skills spec
// (agentskills.io/specification), which the reference validator enforces: only
// these frontmatter fields, a name that is the directory's, a bounded
// description. A Claude-only field (argument-hint, say) fails it.
const SPEC_FIELDS = new Set(['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools'])

function portableSkillProblems() {
  return PLUGINS.flatMap((plugin) => skillProblems(join(plugin, 'skills')))
}

function skillProblems(skills) {
  const problems = []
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
    if (!/^varar(-[a-z0-9]+)*$/.test(dir) || dir.length > 64) problems.push(`${file}: invalid skill name`)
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
