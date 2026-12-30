import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  buildWorkspace,
  type CellDiff,
  type DiagnosticLevels,
  deriveOathBaseline,
  detectDrift,
  driftDiagnostics,
  failureArtifacts,
  isCellMismatchError,
  isReleaseError,
  isSelectionError,
  type NewExample,
  newExamples,
  type OathBaseline,
  type OathWorkspace,
  parse,
  type Reporter,
  type ResolvedSelector,
  readReleaseFailures,
  selectExamples,
  toExampleFailures,
} from '@varar/core'
import { examplesWithRuns, planOath } from '@varar/runner'
import { buildRegistry, contextFactory, stepFilesCalled } from '@varar/varar/registry'
import { test } from 'vitest'
import { updateRequested } from './update-mode.ts'

export type CollectPorts = {
  // Defaults to registering one failing vitest test per diagnostic. The
  // registration lives HERE (not in the generated module) so editors doing
  // static AST test discovery on the transformed oath never see a phantom
  // `test(...)` callsite — only the real per-example ones.
  readonly reporter?: Reporter
  // The number of examples the build-time static plan produced. When the
  // runtime plan disagrees (a step definition the static scanner could not
  // see appeared or vanished), a failing guard test is registered instead of
  // letting the suites silently diverge.
  readonly expectedCount?: number
  // This oath's committed drift baseline (from varar.lock), injected by the
  // plugin. When present, drift is detected and reported as a diagnostic (a
  // failing `varar:diagnostic:drift` test). VARAR_UPDATE=1 accepts all drift:
  // the gate is skipped and the baseline is re-recorded by the reporter at the
  // end of the run.
  readonly baseline?: OathBaseline | null
  // The project's reference topology, inlined by the plugin (ADR 0016): the
  // sources of every oath this one references, transitively, plus the
  // consumed-section keys. Absent in a project that uses no reference blocks.
  readonly workspace?: {
    readonly sources: Readonly<Record<string, string>>
    readonly referenced: ReadonlyArray<string>
  }
  // The absolute paths the `steps` globs matched, and the globs themselves,
  // inlined by the plugin. The build-time plan saw only these files, so a
  // steps() call from any other file — a helper reached by a plain import —
  // registered steps or parameter types that plan never knew about (#124).
  readonly stepFiles?: ReadonlyArray<string>
  readonly stepGlobs?: ReadonlyArray<string>
  // varar.config.json's `diagnostics`, inlined by the plugin: the level of
  // each configurable diagnostic. At `error` it fails the run like any other
  // plan error.
  readonly diagnostics?: DiagnosticLevels
  // Whether this run accepts drift (VARAR_UPDATE), decided by the plugin in
  // the main Node process and inlined. This process may be a sandbox that never
  // sees the shell's environment (#121), so the plugin's answer wins; only a
  // caller that passes nothing (a unit test) falls back to this environment.
  readonly update?: boolean
  // The group this run picked and its selector, resolved by the plugin (ADR
  // 0020). Null or absent: every example runs.
  readonly group?: string | null
  readonly selector?: ResolvedSelector | null
  // The project directory oath paths are relative to, inlined by the plugin.
  // An image block's path is resolved against it, and a comparator's artifacts
  // are written under it (ADR 0023). This process's working directory need not
  // be it (a workspace run from the repository root), which is the fallback.
  readonly root?: string
}

// Baselines derived at collection time, keyed by oath path, waiting for a test
// body to attach them to the file's task meta (the only channel out of the
// worker). Module-scoped because one worker collects several oaths; an entry is
// consumed on first attach, so a re-collected oath (watch mode) always parks a
// freshly derived baseline rather than reusing a stale one.
const pendingBaselines = new Map<string, OathBaseline>()

// The referenced documents this oath's steps came from, parked beside the
// baseline and attached on the same channel.
const pendingDocuments = new Map<string, Readonly<Record<string, string>>>()

// The new examples of each oath's derived baseline, parked beside it.
const pendingNewExamples = new Map<string, ReadonlyArray<NewExample>>()

// Each collected oath's project directory, for the test body that writes a
// failed comparison's artifacts under it.
const roots = new Map<string, string>()

// The key the file-level task meta carries the derived baseline under. The
// reporter reads it back through vitest's TestModule.meta().
export const VARAR_BASELINE_META = 'vararBaseline'

// Marks an oath module that is a discovered oath but contributes no standalone
// example, because every section it holds is referenced from another oath (ADR
// 0016). The reporter writes it an EMPTY .varar/<oath>.json: skipping the file
// would leave the language server showing diagnostics from the run before the
// section was consumed.
export const VARAR_CONSUMED_META = 'vararConsumed'

// The sources of every OTHER oath this one's steps were spliced in from (ADR
// 0016), parked on the file's task meta for the reporter to hash into the run
// result's `documents`. Absent when nothing was spliced in.
export const VARAR_DOCUMENTS_META = 'vararDocuments'

// The paragraphs the derived baseline records as examples that the committed
// one does not know (#120), parked beside the baseline for the reporter to
// name when it writes the lock.
export const VARAR_NEW_EXAMPLES_META = 'vararNewExamples'

export type CollectedExample = {
  readonly name: string
  readonly key: string
  // Unique source lines of the example's matched steps, for the reporter.
  // Lines in THIS oath. A step a reference block spliced in from another oath
  // (ADR 0016) contributes none: its line belongs to that document, and a
  // line-wash renderer would otherwise decorate an unrelated sentence here.
  readonly lines: ReadonlyArray<number>
  // False when the run picked a group this example is not in: it is reported
  // as skipped, with vitest's own skip, and never runs.
  readonly selected: boolean
  readonly run: () => void | Promise<void>
}

// Build the registry from the step modules the virtual module imported, plan
// the oath, and hand back one lazily-executed closure per example. The
// virtual module registers one STATIC `test("literal name", ...)` per example
// — so editors can discover names and locations without running anything —
// and looks each body up here by index via `vararTestBody`.
export function collectVararExamples(
  path: string,
  source: string,
  ports: CollectPorts,
): ReadonlyArray<CollectedExample> {
  const reporter: Reporter = ports.reporter ?? {
    diagnostic: (d) => {
      // A warning is for the authoring tools. A run fails on errors only, as
      // in every port.
      if (d.severity !== 'error') return
      // Located, so a runner's output says where the mistake is: one failing test
      // per diagnostic, named and worded the same in every port (ADR 0016).
      test(`varar:diagnostic:${d.code}`, () => {
        throw new Error(`${path}:${d.span.startLine}:${d.span.startCol}: ${d.message}`)
      })
    },
  }
  if (ports.stepFiles) reportStepsOutsideGlobs(path, ports.stepFiles, ports.stepGlobs ?? [])
  const registry = buildRegistry()
  const workspace = runtimeWorkspace(path, source, ports)
  const p = planOath(path, source, registry, workspace, ports.diagnostics ?? {})
  // Hashes for the documents this oath spliced steps in from go in the run
  // result, so a consumer can tell a stale failure from a live one.
  const spliced = new Set(
    p.examples.flatMap((ex) => ex.steps.map((s) => s.docPath).filter((d) => d !== undefined)),
  )
  if (spliced.size > 0) {
    pendingDocuments.set(
      path,
      Object.fromEntries(
        [...spliced].map((docPath) => [docPath, workspace.docs.get(docPath)?.source ?? '']),
      ),
    )
  }
  // Drift reconciliation, split across the process boundary. Detection happens
  // HERE, against the runtime plan — the same plan every other port reconciles
  // from (RSpec at describe time, JUnit in its selector resolver). A paragraph
  // the baseline recorded as an example that now matches no step surfaces as a
  // drift diagnostic (a failing test); VARAR_UPDATE=1 accepts all drift and
  // skips the gate.
  //
  // The WRITE cannot happen here: this runs per oath, in a worker, in parallel.
  // So a clean (or accepted) run derives the new baseline and parks it for the
  // reporter, which writes varar.lock once, in the main process, at the end
  // of the run. An unacknowledged drift parks nothing, so the old entry stands.
  const update = ports.update ?? updateRequested()
  const drifts = update ? [] : detectDrift(ports.baseline ?? undefined, p.doc, p)
  for (const d of driftDiagnostics(drifts)) reporter.diagnostic(d)
  if (drifts.length === 0) {
    pendingBaselines.set(path, deriveOathBaseline(p.doc, p))
    pendingNewExamples.set(path, newExamples(ports.baseline ?? undefined, p.doc, p))
  }
  const selected = selectedKeys(path, p.examples, ports.selector ?? undefined)
  const group = ports.group ?? undefined
  const root = ports.root ?? process.cwd()
  roots.set(path, root)
  const contexts = {
    ...contextFactory(group),
    resolveImage: (imagePath: string) => pathToFileURL(resolve(root, imagePath)).href,
  }
  const examples = examplesWithRuns(p, contexts, reporter).map(({ example, run }) => ({
    name: example.name,
    key: example.key,
    selected: selected === undefined || selected.has(example.key),
    lines: [
      ...new Set(
        example.steps.filter((s) => s.docPath === undefined).map((s) => s.matchSpan.startLine),
      ),
    ],
    run,
  }))
  if (ports.expectedCount !== undefined && examples.length !== ports.expectedCount) {
    test('varar:stale-oath-transform', () => {
      throw new Error(
        `expected ${ports.expectedCount} example(s) in ${path} but the runtime planned ` +
          `${examples.length}. ${STALE_CAUSES}`,
      )
    })
  }
  return examples
}

// The keys of this oath's examples the group selects, or undefined when no
// group was picked. A selection file line of this oath that selects nothing
// fails the oath with one test, the way a diagnostic does: the selection must
// not shrink quietly.
function selectedKeys(
  path: string,
  examples: ReadonlyArray<{ readonly key: string; readonly tags: ReadonlyArray<string> }>,
  selector: ResolvedSelector | undefined,
): ReadonlySet<string> | undefined {
  if (selector === undefined) return undefined
  const selectable = examples.map((ex) => ({ oathPath: path, key: ex.key, tags: ex.tags }))
  try {
    return new Set(selectExamples(selector, selectable).map((ex) => ex.key))
  } catch (error) {
    if (!isSelectionError(error)) throw error
    test('varar:selection', () => {
      throw error
    })
    return new Set()
  }
}

// The build-time plan and the runtime plan disagree. Either the step files
// changed in between (a re-run fixes it), or the runtime registered steps the
// build-time scan cannot see (a re-run never fixes it), so say both.
const STALE_CAUSES =
  'Either a step file changed after this oath was transformed — re-run the suite — or a ' +
  'step definition or parameter type is registered where the build-time scan cannot see it: ' +
  'in a file the `steps` globs in varar.config.json do not match, or with an expression ' +
  'built at runtime rather than written as a string literal.'

// A stack frame names a module by path, or by file URL under some loaders;
// vite may append a query. Normalise to a bare absolute path.
function framePath(file: string): string {
  const bare = file.split('?')[0] ?? file
  return bare.startsWith('file:') ? fileURLToPath(bare) : bare
}

// Fail the oath when steps() was called from a file the `steps` globs do not
// match. The plugin names an oath's tests from a plan built by scanning only
// the matched files, and the editor finds steps the same way, so what such a
// file declares is invisible to both while the runtime uses it. The two plans
// then disagree on every run, which the stale-transform guard would report as
// a transform a re-run can fix — it cannot (#124).
function reportStepsOutsideGlobs(
  path: string,
  stepFiles: ReadonlyArray<string>,
  stepGlobs: ReadonlyArray<string>,
): void {
  const message = stepsOutsideGlobsMessage({
    path,
    called: stepFilesCalled(),
    stepFiles,
    stepGlobs,
    cwd: process.cwd(),
  })
  if (message === undefined) return
  test('varar:steps-outside-globs', () => {
    throw new Error(message)
  })
}

// The failure for steps() calls from files the `steps` globs do not match, or
// undefined when every caller is a matched step file. `called` holds the
// callers as stack frames name them.
export function stepsOutsideGlobsMessage(input: {
  readonly path: string
  readonly called: ReadonlyArray<string>
  readonly stepFiles: ReadonlyArray<string>
  readonly stepGlobs: ReadonlyArray<string>
  readonly cwd: string
}): string | undefined {
  const matched = new Set(input.stepFiles)
  const outside = input.called.map(framePath).filter((f) => !matched.has(f))
  const first = outside[0]
  if (first === undefined) return undefined
  const files = outside.map((f) => relative(input.cwd, f)).join(', ')
  const globs = input.stepGlobs.length > 0 ? ` (${input.stepGlobs.join(', ')})` : ''
  const ext = extname(first)
  const renamed = `${basename(first, ext)}.steps${ext}`
  return (
    `${input.path}: steps() is called in ${files}, which the \`steps\` globs in ` +
    `varar.config.json${globs} do not match. Varar names an oath's tests, and the editor ` +
    'finds its steps, by reading only the files those globs match, so the step definitions ' +
    'and parameter types declared there are invisible to both. Rename the file to match a ' +
    `glob (e.g. \`${renamed}\`), or add a glob that matches it.`
  )
}

// Structural slice of vitest's TestContext — enough to attach vararResult (per
// test) and the derived baseline (once per file) without importing vitest types
// into the runtime.
type TaskContext = {
  readonly skip?: (note?: string) => never
  readonly task: {
    readonly meta: { vararResult?: unknown }
    readonly file?: { readonly meta: Record<string, unknown> }
  }
}

// Hand the collection-time baseline to the main process on the FILE's task meta,
// where the reporter reads it as TestModule.meta(). Per file, not per test: the
// baseline lists every example, so attaching it to each test would make the
// worker→reporter payload quadratic in a header-bound table's row count.
// Deleting on attach makes this a one-shot per collection.
function attachBaseline(ctx: TaskContext, path: string): void {
  const fileMeta = ctx.task.file?.meta
  if (!fileMeta) return
  const documents = pendingDocuments.get(path)
  // One-shot, like the baseline below: in watch mode an oath whose reference
  // was removed collects again without setting an entry, and a stale map
  // left here would be attached — and its hashes written — a second time.
  pendingDocuments.delete(path)
  if (documents && Object.keys(documents).length > 0) fileMeta[VARAR_DOCUMENTS_META] = documents
  const baseline = pendingBaselines.get(path)
  if (!baseline) return
  pendingBaselines.delete(path)
  fileMeta[VARAR_BASELINE_META] = baseline
  const added = pendingNewExamples.get(path) ?? []
  pendingNewExamples.delete(path)
  if (added.length > 0) fileMeta[VARAR_NEW_EXAMPLES_META] = added
}

// A single failing cell diffs as its bare value ("JMK" vs "JFK"); several diff
// as a value list in document order (`["LGR", "JMK"]` vs `["LHR", "JFK"]`).
// The surrounding step text stays out of the pair — the editor squiggles and
// the error message already locate each cell, so the diff carries only what
// differs, which keeps VS Code's one-line inline decoration legible.
function renderCells(cells: ReadonlyArray<CellDiff>, key: 'expected' | 'actual'): string {
  return cells.length === 1
    ? (cells[0] as CellDiff)[key]
    : `[${cells.map((c) => JSON.stringify(c[key])).join(', ')}]`
}

// vitest shows one error per test. When releasing the state also failed (ADR
// 0021), the example's own failure stays the error shown, and the release
// errors are appended to its message so they are on screen too. The run result
// was built before this, so it carries them separately and unaltered. A passed
// example whose release failed throws a ReleaseError, which already says so.
function withReleaseFailures(error: unknown): unknown {
  const released = readReleaseFailures(error)
  if (released.length === 0 || isReleaseError(error) || !(error instanceof Error)) return error
  const lines = released.map((r) => `  - ${r instanceof Error ? r.message : String(r)}`)
  error.message += `\n\nReleasing the example's state also failed:\n${lines.join('\n')}`
  return error
}

// vitest renders a `- Expected / + Received` diff for any thrown error that
// carries `expected` and `actual` (and the VS Code vitest extension shows the
// same pair in its diff peek), so project the mismatch's structured diff onto
// that pair before the error crosses into vitest. A `format`-rendered cell
// diffs as its document-notation strings ("£2.55" vs "£2.50") — that pair IS
// the diff the author asked for by writing a format. Only an UNFORMATTED
// single object mismatch attaches the raw values instead, so vitest renders
// a structural object diff rather than two JSON strings. Presentation only —
// the pass/fail verdict stays the core's comparison.
function attachExpectedActual(error: unknown): void {
  const e = error as { expected?: unknown; actual?: unknown }
  if (isCellMismatchError(error)) {
    const bad = error.cells
      .filter((c) => !c.ok)
      .sort((a, b) => a.span.startOffset - b.span.startOffset)
    if (bad.length === 0) return
    const single = bad.length === 1 ? (bad[0] as CellDiff) : undefined
    if (
      single &&
      !single.formatted &&
      'actualValue' in single &&
      typeof single.actualValue === 'object'
    ) {
      e.expected = single.expectedValue
      e.actual = single.actualValue
      return
    }
    e.expected = renderCells(bad, 'expected')
    e.actual = renderCells(bad, 'actual')
  }
}

// Write what a comparator made to show an image mismatch (ADR 0023) where the
// run result says it is, and name the files in the error so a terminal shows
// them too. Written here, by the example that failed, rather than by the
// reporter: the bytes would otherwise have to cross to the main process on
// task meta, which is JSON.
function writeArtifacts(error: unknown, path: string): void {
  const files = failureArtifacts(error, path)
  if (files.length === 0) return
  for (const file of files) {
    const out = resolve(roots.get(path) ?? process.cwd(), file.path)
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, file.bytes)
  }
  if (error instanceof Error) {
    error.message += `\n${files.map((f) => `  ${f.path}`).join('\n')}`
  }
}

// The body of the single bookkeeping test a fully-consumed oath registers: it
// contributes no standalone example (every section it holds is referenced from
// another oath — ADR 0016), but it is still a discovered oath, so its drift
// baseline must be recorded like any other's. Registering one test is also what
// keeps vitest from failing the file outright, which it does for a module that
// declares no test at all.
export function vararConsumedBody(path: string): (ctx: TaskContext) => void {
  return (ctx) => {
    attachBaseline(ctx, path)
    const fileMeta = ctx.task.file?.meta
    if (fileMeta) fileMeta[VARAR_CONSUMED_META] = true
  }
}

export function vararTestBody(
  examples: ReadonlyArray<CollectedExample>,
  index: number,
  // The example's key, not its name: two examples under one heading are told
  // apart only by a disambiguated name, so names can't identify them (ADR 0017).
  key: string,
  path: string,
): (ctx: TaskContext) => Promise<void> {
  return async (ctx) => {
    attachBaseline(ctx, path)
    const ex = examples[index]
    if (!ex || ex.key !== key) {
      throw new Error(
        `stale oath transform: expected example #${index} of ${path} to be ` +
          `${JSON.stringify(key)}${ex ? `, found ${JSON.stringify(ex.key)}` : ', but it no longer exists'}. ` +
          STALE_CAUSES,
      )
    }
    const { name, lines } = ex
    if (!ex.selected) {
      ctx.task.meta.vararResult = { name, status: 'skipped', lines }
      ctx.skip?.('not in the group picked with VARAR_GROUP')
      return
    }
    try {
      await ex.run()
      ctx.task.meta.vararResult = { name, status: 'passed', lines }
    } catch (error) {
      ctx.task.meta.vararResult = {
        name,
        status: 'failed',
        lines,
        ...toExampleFailures(error, path, lines[0] ?? 0),
      }
      writeArtifacts(error, path)
      attachExpectedActual(error)
      throw withReleaseFailures(error)
    }
  }
}

// Rebuild the workspace the plugin saw, from what it inlined. The referencing
// oath itself is included, so a same-file reference resolves; `referenced` is
// project-wide, so this oath's own consumed sections are suppressed here
// exactly as they were in the build-time plan.
function runtimeWorkspace(path: string, source: string, ports: CollectPorts): OathWorkspace {
  const inlined = ports.workspace
  if (!inlined || inlined.referenced.length === 0) {
    return buildWorkspace([])
  }
  const docs = [
    parse(path, source),
    ...Object.entries(inlined.sources).map(([p, s]) => parse(p, s)),
  ]
  return { docs: new Map(docs.map((d) => [d.path, d])), referenced: new Set(inlined.referenced) }
}
