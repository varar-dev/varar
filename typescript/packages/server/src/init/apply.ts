// The shell around the init planner: reads a directory into a ProjectView,
// and writes a plan's files.
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { InitChecks, InitPlan, ProjectView } from './types.ts'

// Directories that hold dependencies or build output, never a project's own
// sources. Hidden directories are skipped too.
const IGNORED = new Set([
  'node_modules',
  'dist',
  'build',
  'target',
  'vendor',
  'bin',
  'obj',
  'coverage',
])

// Far more files than a manifest sits among. Past this the listing is cut off,
// which only costs detection a hint.
const MAX_FILES = 20_000

function listFiles(root: string): ReadonlySet<string> {
  const found = new Set<string>()
  const walk = (dir: string): void => {
    const entries = readdirSync(join(root, dir), { withFileTypes: true })
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (found.size >= MAX_FILES) return
      const path = dir === '' ? entry.name : `${dir}/${entry.name}`
      if (entry.isDirectory()) {
        if (!IGNORED.has(entry.name) && !entry.name.startsWith('.')) walk(path)
      } else {
        found.add(path)
      }
    }
  }
  walk('')
  return found
}

export function projectAt(root: string): ProjectView {
  const paths = listFiles(root)
  return {
    paths,
    read: (path) => {
      if (!paths.has(path)) return undefined
      try {
        return readFileSync(join(root, path), 'utf8')
      } catch {
        return undefined
      }
    },
  }
}

// Does `source` parse as TypeScript? Asked of the Node that will load the
// config: node:module's type stripper is a real parser. It runs in a child
// process because in-process it prints an ExperimentalWarning. Any failure,
// a Node too old to have the stripper included, answers false: "cannot
// verify" and "does not parse" both mean the file is left alone.
function parsesAsTypeScript(source: string): boolean {
  const child = spawnSync(
    process.execPath,
    [
      '--no-warnings',
      '-e',
      'const { stripTypeScriptTypes } = require("node:module");' +
        'let s = "";' +
        'process.stdin.on("data", (c) => { s += c }).on("end", () => {' +
        '  try { stripTypeScriptTypes(s, { mode: "strip" }) } catch { process.exit(1) }' +
        '});',
    ],
    { input: source, encoding: 'utf8' },
  )
  return child.status === 0
}

export const nodeChecks: InitChecks = { parsesAsTypeScript }

// Write what the plan creates and updates. Planning already refused to
// overwrite, so every write here is one the plan decided on.
export function applyPlan(root: string, plan: InitPlan): void {
  for (const step of plan.steps) {
    if (step.kind !== 'create' && step.kind !== 'update') continue
    const target = join(root, step.path)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, step.content)
  }
}
