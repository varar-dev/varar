import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { findFiles, loadConfig, toOathPath } from '@varar/config'
import {
  type DiagnosticLevels,
  type OathBaseline,
  parseLockFile,
  type ResolvedSelector,
  selectExamples,
} from '@varar/core'
import {
  groupFromEnv,
  legacyLockPath,
  lockPath as projectLockPath,
  readLockText,
  resolveGroup,
  selectionFileShare,
  strayLines,
} from '@varar/runner'
import type { Plugin } from 'vite'
import { configDefaults } from 'vitest/config'
import { discoverStaticExamples, type StaticExample } from './static-examples.ts'
import { updateRequested } from './update-mode.ts'
import {
  hasConsumedSection,
  type OathSources,
  projectWorkspace,
  referencedKeys,
  referencedSources,
} from './workspace.ts'

export type VararVitestPluginOptions = {
  readonly cwd?: string
}

// A file is a var oath iff it was discovered by the configured `docs` globs.
// Vite may append a query suffix (e.g. `?v=123`) to module ids, so strip it
// before matching against the discovered absolute paths.
export function isVararOathId(id: string, oathFiles: ReadonlySet<string>): boolean {
  const path = id.split('?')[0] ?? id
  return oathFiles.has(path)
}

export function vararVitestPlugin(options: VararVitestPluginOptions = {}): Plugin {
  const cwd = options.cwd ?? process.cwd()
  let stepFiles: ReadonlyArray<string> = []
  let stepGlobs: ReadonlyArray<string> = []
  let diagnosticLevels: DiagnosticLevels = {}
  // Absolute paths of the oath files discovered from `cfg.docs`. The `load`
  // hook transforms only these into virtual test modules — there is no longer
  // a `.md` extension to key off of.
  let oathFiles: ReadonlySet<string> = new Set()
  // Absolute path to varar.config.json when one exists — watched so a config
  // edit re-transforms oaths in watch mode.
  let configJsonPath: string | undefined
  // Absolute path to the committed drift baseline (varar.lock).
  const lockPath = projectLockPath(cwd)
  // The group VARAR_GROUP picked (ADR 0020), and its selector resolved against
  // the project. Read here, in the main process, and inlined into every oath
  // module like `update`: the oaths may run where the environment is not seen.
  const oathPaths = (): ReadonlyArray<string> => [...oathFiles].map((f) => toOathPath(cwd, f))
  let group: string | undefined
  let selector: ResolvedSelector | undefined
  return {
    name: '@varar/vitest',
    // Keep oath modules out of vitest's on-disk module cache (fsModuleCache).
    // It keys a module by its own source, but an oath's transform also depends
    // on the step files, varar.lock, varar.config.json and every other
    // oath. Cached, a step-file edit left the old transform in place on every
    // later run, failing the stale-transform guard until the cache was cleared
    // by hand (#124). Re-planning is cheap: the scanned registry is reused
    // across oaths in memory (static-examples.ts).
    configureVitest({ defineCacheKeyGenerator }) {
      defineCacheKeyGenerator(({ id }) => (isVararOathId(id, oathFiles) ? false : undefined))
    },
    async config() {
      // varar.config.json is the single source of truth for which files are oaths.
      // Drive vitest's collection from it so an excluded `.md` is never handed
      // to vite as a raw-markdown "script" (which fails to parse). Globs are
      // made absolute against `cwd`; setting `test.exclude` *replaces* vitest's
      // defaults, so re-add `configDefaults.exclude` to keep `node_modules` &c.
      // out.
      const cfg = await loadConfig(cwd)
      const abs = (g: string) => resolve(cwd, g)
      return {
        // Force a single @varar/varar (and @varar/core) module instance.
        // The authoring API (steps) and the registry glue
        // (@varar/varar/registry, used by runtime.ts) MUST share one module so
        // buildRegistry() sees the steps registered via steps(). Under
        // resolve.preserveSymlinks these can split into two instances, leaving
        // an empty registry and zero steps run with no error — so we dedupe.
        resolve: { dedupe: ['@varar/varar', '@varar/core'] },
        test: {
          include: cfg.docs.include.map(abs),
          exclude: [...configDefaults.exclude, ...cfg.docs.exclude.map(abs)],
        },
      }
    },
    async configResolved() {
      const cfg = await loadConfig(cwd)
      stepGlobs = cfg.steps
      diagnosticLevels = cfg.diagnostics
      stepFiles = findFiles(cwd, cfg.steps)
      oathFiles = new Set(findFiles(cwd, cfg.docs.include, cfg.docs.exclude))
      const abs = resolve(cwd, 'varar.config.json')
      configJsonPath = existsSync(abs) ? abs : undefined
      group = groupFromEnv()
      // An undeclared group, a missing selection file, or a selection file
      // line naming no discovered oath fails the run here, before any example
      // runs. Lines naming a discovered oath are checked when that oath plans.
      selector = group === undefined ? undefined : resolveGroup(cwd, cfg, group, oathPaths())
      if (selector?.select === 'file') {
        selectExamples({ ...selector, text: strayLines(selector.text, oathPaths()) }, [])
      }
    },
    async load(id) {
      if (!isVararOathId(id, oathFiles)) return null
      const absPath = id.split('?')[0] ?? id
      const source = readFileSync(absPath, 'utf8')
      // The transform result depends on the step definitions (they decide
      // which paragraphs are examples), so a step-file edit must re-transform
      // every oath in watch mode.
      for (const f of stepFiles) this.addWatchFile(f)
      if (configJsonPath) this.addWatchFile(configJsonPath)
      // Editing the baseline re-transforms so the drift gate reflects it.
      this.addWatchFile(lockPath)
      this.addWatchFile(legacyLockPath(cwd))
      // This oath's identity: POSIX path relative to cwd. Keys varar.lock
      // and .varar/, and is the `doc.path` both the static plan below and the
      // runtime plan see — they must agree (ADR 0016).
      const oathPath = toOathPath(cwd, absPath)
      // Any oath can consume a section of this one, or be consumed by it, so
      // every oath is a watch dependency of every transform (ADR 0016).
      for (const f of oathFiles) if (f !== absPath) this.addWatchFile(f)
      const workspace = projectWorkspace(cwd, [...oathFiles])
      const examples = await discoverStaticExamples({
        oathPath,
        source,
        stepFiles: stepFiles.map((path) => ({ path, source: readFileSync(path, 'utf8') })),
        workspace,
      })
      const lockText = readLockText(cwd)
      const lock = lockText ? parseLockFile(lockText) : null
      const baseline = lock?.oaths[oathPath] ?? null
      return generateVirtualModule({
        oathPath,
        root: cwd,
        ...(group !== undefined && selector !== undefined
          ? {
              group,
              selector:
                selector.select === 'file'
                  ? { ...selector, text: selectionFileShare(selector.text, oathPath) }
                  : selector,
            }
          : {}),
        stepImports: stepFiles,
        stepGlobs,
        diagnostics: diagnosticLevels,
        update: updateRequested(),
        source,
        examples,
        baseline,
        referencedSources: referencedSources(workspace, oathPath),
        referencedKeys: referencedKeys(workspace),
        consumed: hasConsumedSection(workspace, oathPath),
      })
    },
  }
}

export type GenerateInput = {
  readonly oathPath: string
  // The project directory `oathPath` is relative to: where the runtime finds
  // an image block's file and writes a comparison's artifacts (ADR 0023).
  readonly root?: string
  // The group this run picked and its resolved selector (ADR 0020). A file
  // selector carries only this oath's share of the selection file.
  readonly group?: string
  readonly selector?: ResolvedSelector
  readonly stepImports: ReadonlyArray<string>
  // The `steps` globs the imports came from, quoted by the runtime when a
  // steps() call arrives from a file they do not match.
  readonly stepGlobs?: ReadonlyArray<string>
  // varar.config.json's `diagnostics`, handed to the runtime plan.
  readonly diagnostics?: DiagnosticLevels
  // Whether this run accepts drift (VARAR_UPDATE), read here, in the main Node
  // process. The oaths may run in a sandbox that never sees the shell's
  // environment — workerd under @cloudflare/vitest-pool-workers, a browser —
  // so the answer travels inside the module rather than being looked up there
  // (#121). Oath modules skip vitest's on-disk cache, so it is never stale.
  readonly update?: boolean
  readonly source?: string
  // Statically discovered examples (see discoverStaticExamples). Each one
  // becomes a `test("literal name", ...)` call placed at its own markdown
  // line/column.
  readonly examples?: ReadonlyArray<StaticExample>
  // This oath's drift baseline from varar.lock (or null when unbaselined),
  // inlined so the runtime can run the read-only drift gate.
  readonly baseline?: OathBaseline | null
  // The sources of every oath this one references, transitively, and the
  // project's consumed-section keys — inlined so the runtime plan sees the same
  // workspace the build-time plan did (ADR 0016). Both empty in a project that
  // uses no reference blocks, which is the common case.
  readonly referencedSources?: OathSources
  readonly referencedKeys?: ReadonlyArray<string>
  // True when every section of this oath is consumed by a reference elsewhere
  // — it contributes no standalone example, and must not become a zero-test
  // file.
  readonly consumed?: boolean
}

// The generated module preserves an IDENTITY LINE MAPPING to the markdown
// source: all imports and setup are squeezed onto line 1, and each example's
// `test(...)` call sits at the example's own line and column. Runtime stack
// traces (vitest's includeTaskLocation) and editor AST discovery therefore
// point at the right oath line — with a string-literal test name — without
// any source map.
export function generateVirtualModule(input: GenerateInput): string {
  const sourceJson = JSON.stringify(input.source ?? '')
  const pathJson = JSON.stringify(input.oathPath)
  const baselineJson = JSON.stringify(input.baseline ?? null)
  const workspaceJson = JSON.stringify({
    sources: Object.fromEntries(input.referencedSources ?? new Map()),
    referenced: input.referencedKeys ?? [],
  })
  const examples = input.examples ?? []
  const stepFilesJson = JSON.stringify(input.stepImports)
  const stepGlobsJson = JSON.stringify(input.stepGlobs ?? [])
  const header: string[] = [
    "import { test } from 'vitest'",
    // Everything the generated module needs comes from @varar/vitest —
    // the one package the consumer directly depends on. Importing e.g.
    // @varar/core here would fail under pnpm's strict node_modules
    // layout, because the module id (the oath path) resolves in the
    // consumer's project, where transitive deps are not visible.
    "import { collectVararExamples, vararConsumedBody, vararTestBody } from '@varar/vitest/runtime'",
    ...input.stepImports.map((p) => `import ${JSON.stringify(p)}`),
    `const PATH = ${pathJson}`,
    // Diagnostics and the stale-transform guard register their tests inside
    // collectVararExamples, so the only `test(...)` callsites in this module
    // are the real per-example ones below — static AST discovery sees an
    // exact test tree.
    `const EXAMPLES = collectVararExamples(PATH, ${sourceJson}, { expectedCount: ${examples.length}, baseline: ${baselineJson}, workspace: ${workspaceJson}, stepFiles: ${stepFilesJson}, stepGlobs: ${stepGlobsJson}, diagnostics: ${JSON.stringify(input.diagnostics ?? {})}, update: ${input.update === true}, group: ${JSON.stringify(input.group ?? null)}, selector: ${JSON.stringify(input.selector ?? null)}${input.root !== undefined ? `, root: ${JSON.stringify(input.root)}` : ''} })`,
  ]
  // Every section of this oath is consumed by a reference elsewhere, so it
  // holds no standalone example. It is still a discovered oath: it plans, and
  // its drift baseline is recorded like any other's. One bookkeeping test does
  // that — and keeps vitest from failing the file, which it does for a module
  // that declares no test at all ("No test suite found in file"). ADR 0016.
  if (examples.length === 0 && input.consumed === true) {
    const label = JSON.stringify(`varar:referenced-elsewhere`)
    return `${header.join(';')};test(${label}, vararConsumedBody(PATH))\n`
  }
  const testCall = (ex: StaticExample, i: number): string => {
    const nameJson = JSON.stringify(ex.name)
    return `test(${nameJson}, vararTestBody(EXAMPLES, ${i}, ${JSON.stringify(ex.key)}, PATH))`
  }
  const lastLine = Math.max(1, ...examples.map((e) => e.line))
  const lines: string[] = new Array(lastLine).fill('')
  lines[0] = header.join(';')
  examples.forEach((ex, i) => {
    if (ex.line <= 1) {
      lines[0] += `;${testCall(ex, i)}`
    } else {
      const at = ex.line - 1
      const indented = ' '.repeat(Math.max(0, ex.col - 1)) + testCall(ex, i)
      lines[at] = lines[at] ? `${lines[at]};${testCall(ex, i)}` : indented
    }
  })
  return `${lines.join('\n')}\n`
}
