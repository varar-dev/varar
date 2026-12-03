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
  [`${PLUGIN}/.lsp.json`, /@varar\/lsp@([^"]*)"/],
  [`${PLUGIN}/.mcp.json`, /@varar\/cli@([^"]*)"/],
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
  const expected = JSON.parse(read('typescript/packages/cli/package.json')).version
  for (const [file, pattern] of PINS) {
    const found = pattern.exec(read(file))?.[1]
    if (found !== expected) {
      problems.push(`${file}: version ${found ?? '(none)'}, expected ${expected} (run release/stamp.sh)`)
    }
  }
  const setup = read(`${PLUGIN}/skills/setup/SKILL.md`)
  for (const entry of readdirSync(join(ROOT, 'examples'), { withFileTypes: true })) {
    if (entry.isDirectory() && !entry.name.startsWith('.') && !setup.includes(`\`${entry.name}\``)) {
      problems.push(`${PLUGIN}/skills/setup/SKILL.md: no row for example project ${entry.name}`)
    }
  }
  for (const lang of JSON.parse(read('languages.json'))) {
    if (lang.scaffold && !setup.includes(lang.scaffold.code)) {
      problems.push(`${PLUGIN}/skills/setup/SKILL.md: missing ${lang.label}'s scaffold command "${lang.scaffold.code}"`)
    }
  }
  if (problems.length > 0) {
    for (const p of problems) console.error(p)
    process.exit(1)
  }
  console.log(`plugin pinned to ${expected}; setup skill covers every example project`)
}

const [command, version] = process.argv.slice(2)
if (command === 'stamp' && version) stamp(version)
else if (command === 'check') check()
else {
  console.error('usage: plugin-version.mjs stamp <version> | check')
  process.exit(2)
}
