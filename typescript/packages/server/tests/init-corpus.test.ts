// conformance/init/cases/<case>/ pins what `init` does to a project:
//
//   before/        the project as init finds it (may be empty)
//   after/         the same project once the plan is applied
//   case.json      { "target"?: the target to ask for; omitted = detect }
//   report.txt     what init says it did, and what to run next
//
// VARAR_UPDATE_GOLDENS=1 rewrites after/ and report.txt from the planner.
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { applyPlan, nodeChecks, projectAt } from '../src/init/apply.ts'
import { describePlan, planInit, TARGETS } from '../src/init/index.ts'

const REPO = fileURLToPath(new URL('../../../../', import.meta.url))
const CASES = join(REPO, 'conformance/init/cases')
const UPDATE = process.env.VARAR_UPDATE_GOLDENS === '1'
// The version in every golden: a real one would change them at each release.
const VERSION = '1.2.3'

// What a build tool leaves behind when an editor opens a case as a project
// (Gradle's cache, with lock files that differ run to run). No project file,
// and init never writes there.
const TOOL_CACHES: ReadonlySet<string> = new Set(['.gradle'])

function tree(root: string): Readonly<Record<string, string>> {
  if (!existsSync(root)) return {}
  const files: Record<string, string> = {}
  const walk = (dir: string): void => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = dir === '' ? entry.name : `${dir}/${entry.name}`
      if (entry.isDirectory()) {
        if (!TOOL_CACHES.has(entry.name)) walk(path)
      }
      // An empty before/ is kept in git by a .gitkeep, which is no project file.
      else if (entry.name !== '.gitkeep') files[path] = readFileSync(join(root, path), 'utf8')
    }
  }
  walk('')
  return files
}

function run(name: string): {
  readonly report: string
  readonly after: Readonly<Record<string, string>>
} {
  const dir = join(CASES, name)
  const spec = JSON.parse(readFileSync(join(dir, 'case.json'), 'utf8')) as { target?: string }
  const work = mkdtempSync(join(tmpdir(), 'varar-init-'))
  try {
    if (existsSync(join(dir, 'before')))
      cpSync(join(dir, 'before'), work, {
        recursive: true,
        filter: (source) => !TOOL_CACHES.has(basename(source)),
      })
    rmSync(join(work, '.gitkeep'), { force: true })
    const outcome = planInit(projectAt(work), nodeChecks, VERSION, spec.target)
    if (!outcome.ok) {
      const candidates = outcome.candidates.map((c) => `candidate: ${c.target} (${c.reason})`)
      return {
        report: [`error: ${outcome.error}`, ...candidates, ''].join('\n'),
        after: tree(work),
      }
    }
    applyPlan(work, outcome.plan)
    const report = `target: ${outcome.plan.target} (${outcome.reason})\n${describePlan(outcome.plan)}`
    return { report, after: tree(work) }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

const cases = readdirSync(CASES, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()

describe('init corpus', () => {
  for (const name of cases) {
    it(name, () => {
      const dir = join(CASES, name)
      const { report, after } = run(name)
      if (UPDATE) {
        rmSync(join(dir, 'after'), { recursive: true, force: true })
        writeFileSync(join(dir, 'report.txt'), report)
        for (const [path, content] of Object.entries(after)) {
          const target = join(dir, 'after', path)
          mkdirSync(dirname(target), { recursive: true })
          writeFileSync(target, content)
        }
      }
      expect(report).toBe(readFileSync(join(dir, 'report.txt'), 'utf8'))
      expect(after).toEqual(tree(join(dir, 'after')))
    })
  }

  it('has a fresh-project case for every target', () => {
    const missing = TARGETS.map((target) => target.id).filter(
      (id) => !cases.includes(`${id}-fresh`),
    )
    expect(missing).toEqual([])
  })

  it("writes the sample project's own files where projects.json says they are the same", () => {
    const manifest = JSON.parse(
      readFileSync(join(REPO, 'conformance/init/projects.json'), 'utf8'),
    ) as { projects: ReadonlyArray<{ target: string; same: ReadonlyArray<string> }> }
    expect(manifest.projects.map((project) => project.target).sort()).toEqual(
      TARGETS.map((target) => target.id).sort(),
    )
    for (const project of manifest.projects) {
      expect(project.same.length, project.target).toBeGreaterThan(0)
      const fresh = tree(join(CASES, `${project.target}-fresh`, 'after'))
      for (const path of project.same) {
        const sample = readFileSync(join(REPO, 'examples', project.target, path), 'utf8')
        expect(fresh[path], `${project.target}: ${path}`).toBe(sample)
      }
    }
  })

  it('is idempotent: running init on its own output changes nothing', () => {
    for (const name of cases) {
      const after = join(CASES, name, 'after')
      if (!existsSync(after)) continue
      const spec = JSON.parse(readFileSync(join(CASES, name, 'case.json'), 'utf8')) as {
        target?: string
      }
      const outcome = planInit(projectAt(after), nodeChecks, VERSION, spec.target)
      if (!outcome.ok) continue
      const writes = outcome.plan.steps.filter((s) => s.kind === 'create' || s.kind === 'update')
      expect(
        writes.map((s) => s.path),
        name,
      ).toEqual([])
    }
  })
})
