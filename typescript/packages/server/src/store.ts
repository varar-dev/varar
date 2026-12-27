import type { Config } from '@varar/config'
import {
  addToSelection,
  createRegistry,
  deriveExampleKey,
  deriveOathBaseline,
  detectDrift,
  driftDetected,
  emptyWorkspace,
  LEGACY_LOCK_FILE_NAME,
  LOCK_FILE_NAME,
  type LockFile,
  liveExamples,
  parse,
  parseLockFile,
  plan,
  type Span,
  selectionLine,
  stringifyLockFile,
} from '@varar/core'
import {
  buildWorkspaceIndex,
  createIndexCache,
  createTreeSitterScanner,
  type DiagnosticRef,
  type GrammarLoader,
  languageIdForPath,
  type PlannedOath,
  type StepDefScanner,
  type WorkspaceIndex,
} from '@varar/language'
import type { FileSystem } from './file-system.ts'
import { stepFileGlobs } from './step-globs.ts'

export type { FileSystem } from './file-system.ts'

export type StoreDeps = {
  readonly fs: FileSystem
  readonly config: Config
  // Supplies tree-sitter grammar bytes for step-def extraction. Every
  // environment provides one — Node resolves the `.wasm` from node_modules,
  // the browser worker fetches bundled URLs — so extraction goes through the
  // one tree-sitter scanner everywhere.
  readonly grammarLoader: GrammarLoader
  // The project root: the directory varar.config.json is in, absolute. Group
  // selection files are relative to it. Absent where there is no project on
  // disk (the browser), and adding to a group is then refused.
  readonly root?: string
}

// What adding an example (or a whole oath) to a group did. `file` is the
// selection file, absolute; `line` the line that selects the example;
// `changed` false when the file already selected it.
export type AddToGroupResult =
  | {
      readonly ok: true
      readonly file: string
      readonly line: string
      readonly changed: boolean
    }
  | { readonly ok: false; readonly error: string }

// What adding a paragraph to the lock did, or why it could not: `file` is
// varar.lock, absolute; `line` the lock line that records the paragraph;
// `changed` false when the lock already recorded it.
export type AddToLockResult = AddToGroupResult

export type Store = {
  reindex(): Promise<void>
  index(): WorkspaceIndex
  snippetTemplate(language: string): string | undefined
  stepGlobs(): ReadonlyArray<string>
  // The step files found at the last reindex — used by the LSP's
  // per-language snippet-selection algorithm to pick the language owning the
  // most step files when several are configured.
  stepPaths(): ReadonlyArray<string>
  // Whether a file is an oath — i.e. it was discovered by the `docs` globs.
  // There is no `.md` extension to key off of; the config defines oaths.
  isDoc(path: string): boolean
  // Accept drift for one oath: re-record its varar.lock baseline to the
  // current live examples, so a now-prose paragraph is no longer flagged. The
  // caller reindexes afterwards to clear the squiggle.
  acceptDrift(absPath: string): Promise<void>
  // The `file` groups the config declares, in declaration order: the groups
  // an example can be added to (ADR 0020).
  fileGroups(): ReadonlyArray<string>
  // Add the example at `line` (1-based) of an oath to a `file` group's
  // selection file, creating the file if needed; with no line, the whole oath.
  // The line written is the one the selector reads: the example's key, from
  // the plan.
  addToGroup(group: string, absPath: string, line?: number): Promise<AddToGroupResult>
  // Record the paragraph at `line` (1-based) of an oath in varar.lock as an
  // example, before any step matches it (#220). Drift then reports it until a
  // step does, so a paragraph written ahead of its implementation cannot stay
  // prose unnoticed. Refuses a paragraph that already is an example.
  addToLock(absPath: string, line: number): Promise<AddToLockResult>
  fs(): FileSystem
}

// The workspace's drift baseline: varar.lock, else a version 2 varar.lock.json
// not yet migrated (ADR 0017), with the root directory it sits in. The root is
// cut from the path string, so this stays free of node:path for the browser
// build.
async function locateLock(
  fs: FileSystem,
): Promise<{ readonly abs: string; readonly root: string } | undefined> {
  for (const name of [LOCK_FILE_NAME, LEGACY_LOCK_FILE_NAME]) {
    const [abs] = await fs.list({ include: [name], exclude: [] })
    if (abs) return { abs, root: abs.slice(0, abs.length - name.length).replace(/[/\\]+$/, '') }
  }
  return undefined
}

// Drift diagnostics for the workspace: for each oath with a varar.lock
// baseline entry, a paragraph that was an example and now matches no step.
// Returns [] when there is no baseline (e.g. the browser, whose memory FS has
// no varar.lock — drift there is shown via the run pipeline, not the LSP).
async function driftDiagnosticRefs(
  fs: FileSystem,
  oathFiles: ReadonlyArray<{ readonly path: string; readonly source: string }>,
  // The plans the workspace index just built. Drift used to re-parse and
  // re-plan every oath here, doubling the cost of every keystroke; it reads
  // them from the index instead.
  planned: ReadonlyMap<string, PlannedOath>,
): Promise<DiagnosticRef[]> {
  const located = await locateLock(fs)
  if (!located) return []
  let lockText: string
  try {
    lockText = await fs.read(located.abs)
  } catch {
    return []
  }
  const lock = parseLockFile(lockText)
  if (!lock) return []
  const { root } = located
  const refs: DiagnosticRef[] = []
  for (const vf of oathFiles) {
    const oathPath = toOathPath(root, vf.path)
    const baseline = lock.oaths[oathPath]
    if (!baseline) continue
    const indexed = planned.get(vf.path)
    if (!indexed) continue
    for (const drift of detectDrift(baseline, indexed.doc, indexed.plan)) {
      const diag = driftDetected({ name: drift.name, span: drift.span })
      refs.push({
        oathPath: vf.path,
        code: diag.code,
        // A warning (amber) in the editor — same as the browser — while the
        // runner treats drift as a hard failure.
        severity: 'warning',
        message: diag.message,
        range: {
          start: { line: drift.span.startLine, character: drift.span.startCol },
          end: { line: drift.span.endLine, character: drift.span.endCol },
        },
      })
    }
  }
  return refs
}

function toOathPath(root: string, abs: string): string {
  const rel = abs.startsWith(root) ? abs.slice(root.length) : abs
  return rel
    .replace(/^[/\\]+/, '')
    .split('\\')
    .join('/')
}

export function createStore(deps: StoreDeps): Store {
  const { fs, config, grammarLoader } = deps
  const stepGlobs = stepFileGlobs(config.steps)
  let current: WorkspaceIndex = {
    stepDefs: [],
    matches: [],
    diagnostics: [],
    registry: createRegistry(),
    workspace: emptyWorkspace(),
    oaths: new Map(),
  }
  // Created once, lazily, on the first reindex — not in createStore itself,
  // which stays synchronous. Later reindexes reuse it.
  let scannerPromise: Promise<StepDefScanner> | undefined
  let scannerKey: string | undefined
  let currentStepPaths: ReadonlyArray<string> = []
  // Survives across reindexes: a keystroke then re-scans no step files and
  // re-parses and re-plans only the file that changed.
  const indexCache = createIndexCache()
  return {
    async reindex() {
      const stepPaths = await fs.list({ include: stepGlobs, exclude: [] })
      currentStepPaths = stepPaths
      // Derive the scanner's language set from what's actually on disk, so a
      // TS-only workspace never pays to load python/java/kotlin grammars —
      // and rebuild the scanner only when that set changes (dialects are
      // cached per loader inside the scanner module, so a wider rebuild
      // reuses already-loaded grammars).
      const languages = [...new Set(stepPaths.map(languageIdForPath))]
        .filter((id): id is NonNullable<typeof id> => id !== undefined)
        .sort()
      const key = languages.join(',')
      if (key !== scannerKey) {
        scannerKey = key
        scannerPromise = createTreeSitterScanner(
          grammarLoader,
          languages.length > 0 ? languages : undefined,
        )
      }
      // Always assigned by the first reindex (scannerKey starts undefined, so
      // the initial key comparison never matches).
      // biome-ignore lint/style/noNonNullAssertion: set on the first reindex
      const scanner = await scannerPromise!
      const varPaths = await fs.list(config.docs)
      const stepFiles = await Promise.all(
        stepPaths.map(async (path) => ({ path, source: await fs.read(path) })),
      )
      const oathFiles = await Promise.all(
        varPaths.map(async (path) => ({ path, source: await fs.read(path) })),
      )
      current = buildWorkspaceIndex(
        {
          stepFiles,
          oathFiles,
          scanner,
          diagnostics: config.diagnostics,
        },
        indexCache,
      )
      // Drift is a run-result concern, but the LSP surfaces it live: a
      // paragraph the committed varar.lock recorded as an example that now
      // matches no step gets a warning squiggle. Additive to the index's own
      // parse/plan diagnostics.
      const drift = await driftDiagnosticRefs(fs, oathFiles, current.oaths)
      if (drift.length > 0)
        current = { ...current, diagnostics: [...current.diagnostics, ...drift] }
    },
    index: () => current,
    snippetTemplate: (language) =>
      Object.hasOwn(config.snippets, language) ? config.snippets[language] : undefined,
    stepGlobs: () => stepGlobs,
    stepPaths: () => currentStepPaths,
    // Delegates to the filesystem port so unsaved editor buffers (which the
    // disk-backed index can't see) are still recognised as oath docs.
    isDoc: (path) => fs.matches(path, config.docs),
    async acceptDrift(absPath) {
      const located = await locateLock(fs)
      // No baseline file yet → nothing has been recorded, so nothing to accept.
      if (!located) return
      const existing = parseLockFile(await fs.read(located.abs).catch(() => ''))
      const oathPath = toOathPath(located.root, absPath)
      const source = await fs.read(absPath)
      const doc = parse(absPath, source)
      const baseline = deriveOathBaseline(
        doc,
        plan(doc, current.registry, current.workspace, config.diagnostics),
      )
      const next: LockFile = {
        version: 3,
        oaths: { ...(existing?.oaths ?? {}), [oathPath]: baseline },
      }
      // Always varar.lock, even when migrating: the file system here has no
      // delete, so a legacy varar.lock.json is left for the next test run to
      // retire. Every reader prefers varar.lock, so the two can't disagree.
      const target = located.abs.endsWith(LOCK_FILE_NAME)
        ? located.abs
        : `${located.abs.slice(0, located.abs.length - LEGACY_LOCK_FILE_NAME.length)}${LOCK_FILE_NAME}`
      await fs.write(target, stringifyLockFile(next))
    },
    fileGroups: () =>
      Object.entries(config.groups)
        .filter(([, selector]) => selector.select === 'file')
        .map(([name]) => name),
    async addToGroup(group, absPath, line) {
      const { root } = deps
      if (root === undefined)
        return { ok: false, error: 'Adding to a group needs a project on disk.' }
      const selector = Object.hasOwn(config.groups, group) ? config.groups[group] : undefined
      if (selector === undefined) {
        const names = Object.keys(config.groups)
        return {
          ok: false,
          error: `No group "${group}" in varar.config.json${names.length === 0 ? ' (it declares no groups)' : ` (declared: ${names.join(', ')})`}.`,
        }
      }
      if (selector.select !== 'file') {
        return {
          ok: false,
          error: `Group "${group}" selects by ${selector.select}, not by a selection file: only a "file" group can have an example added.`,
        }
      }
      const planned = current.oaths.get(absPath)
      const oathPath = toOathPath(root, absPath)
      if (planned === undefined)
        return { ok: false, error: `${oathPath} is not an oath: the docs globs don't match it.` }
      const examples = planned.plan.examples
      let key: string | undefined
      if (line !== undefined) {
        const example = examples.find((ex) => ex.span.startLine <= line && line <= ex.span.endLine)
        if (example === undefined)
          return { ok: false, error: `${oathPath}:${line} is not in an example.` }
        key = example.key
      } else if (examples.length === 0) {
        return { ok: false, error: `${oathPath} has no example.` }
      }
      const file = selector.path.startsWith('/')
        ? selector.path
        : `${root.replace(/[/\\]+$/, '')}/${selector.path.replace(/^\.\//, '')}`
      const text = await fs.read(file).catch(() => '')
      const next = addToSelection(text, oathPath, key)
      if (next !== text) await fs.write(file, next)
      return { ok: true, file, line: selectionLine(oathPath, key), changed: next !== text }
    },
    async addToLock(absPath, line) {
      const { root } = deps
      if (root === undefined)
        return { ok: false, error: 'Adding to varar.lock needs a project on disk.' }
      const planned = current.oaths.get(absPath)
      const located = await locateLock(fs)
      const lockRoot = located?.root ?? root.replace(/[/\\]+$/, '')
      const oathPath = toOathPath(lockRoot, absPath)
      if (planned === undefined)
        return { ok: false, error: `${oathPath} is not an oath: the docs globs don't match it.` }
      const { doc, plan: oathPlan } = planned
      const candidate = doc.examples.find((c) => c.span.startLine <= line && line <= c.span.endLine)
      if (candidate === undefined)
        return { ok: false, error: `${oathPath}:${line} is not in a paragraph.` }
      const within = (span: Span) =>
        span.startOffset < candidate.span.endOffset && candidate.span.startOffset < span.endOffset
      if (oathPlan.examples.some((ex) => within(ex.span)))
        return {
          ok: false,
          error: `${oathPath}:${line} already is an example: a run records it in varar.lock.`,
        }
      if (oathPlan.consumed.some(within))
        return {
          ok: false,
          error: `${oathPath}:${line} is in a section another example references: it runs there.`,
        }
      const key = deriveExampleKey(candidate.body)
      const existing = located ? parseLockFile(await fs.read(located.abs).catch(() => '')) : null
      // An oath the lock has not recorded yet gets its live examples too, so
      // the next run does not announce every one of them as new.
      const before = existing?.oaths[oathPath]?.paragraphs ?? liveExamples(doc, oathPlan)
      const changed = !before.includes(key)
      const file = located?.abs.endsWith(LOCK_FILE_NAME)
        ? located.abs
        : `${lockRoot}/${LOCK_FILE_NAME}`
      if (changed) {
        const next: LockFile = {
          version: 3,
          oaths: { ...(existing?.oaths ?? {}), [oathPath]: { paragraphs: [...before, key] } },
        }
        await fs.write(file, stringifyLockFile(next))
      }
      return { ok: true, file, line: selectionLine(oathPath, key), changed }
    },
    fs: () => fs,
  }
}
