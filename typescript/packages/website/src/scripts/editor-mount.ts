import { foldGutter } from '@codemirror/language'
import { LSPClient, languageServerExtensions } from '@codemirror/lsp-client'
import { Annotation, EditorSelection, EditorState, type Extension } from '@codemirror/state'
import { lineNumbers } from '@codemirror/view'
import { hashSource } from '@varar/core'
import { basicSetup, EditorView, minimalSetup } from 'codemirror'
import { exampleBoundaries } from '../lib/cm-example-boundaries.ts'
import {
  flashExtension,
  flashRange,
  type GenerateSnippet,
  stepGenAffordance,
} from '../lib/cm-generate-step.ts'
import { CM_LANGUAGE, markdownHighlight } from '../lib/cm-languages.ts'
import { replayCaret, setReplayCaret } from '../lib/cm-replay-caret.ts'
import { setDrift, setRunResults, varRunExtension } from '../lib/cm-run.ts'
import { semanticTokens } from '../lib/cm-semantic-tokens.ts'
import { serverDiagnostics, takeServerDiagnostics } from '../lib/cm-server-diagnostics.ts'
import { softWrap } from '../lib/cm-soft-wrap.ts'
import { varEditorThemeExt } from '../lib/cm-var-theme.ts'
import {
  EDITOR_STATE_EVENT,
  fileKey,
  formatPin,
  matchingVersion,
  parsePin,
  type RunState,
  type Start,
} from '../lib/editor-state.ts'
import { type OathStatus, oathStatus } from '../lib/oath-status.ts'
import { planReplay, type ReplayOp } from '../lib/replay-plan.ts'
import { runOath } from '../lib/run-client.ts'
import { groupRunInputs } from '../lib/run-grouping.ts'
import { currentLang, langOfPath, onLangChange, type SiteLang } from '../lib/site-lang.ts'
import { joinStepParamTokens } from '../lib/var-capsule-tokens.ts'
import { varTokenTheme } from '../lib/var-token-theme.ts'
import { workerTransport } from '../lib/worker-transport.ts'
import { mountPair, type Pair } from './editor-pair.ts'

// One shared LSP client (one worker) for the whole page.
let sharedClient: LSPClient | null = null

// Collects every mounted <Editor>'s <File> children across the WHOLE page —
// not just the caller's own editor — so the LSP worker can cross-reference
// oaths against step definitions even if they live in a different <Editor>
// instance. Called once, before the worker is created, so the full seed is
// known upfront.
function collectPageSeed(): Record<string, string> {
  const seed: Record<string, string> = {}
  for (const editorEl of document.querySelectorAll<HTMLElement>('.file-editor')) {
    // Each file as its editor starts it (see <Editor start>), so the language
    // server knows the same text the reader sees.
    for (const file of readFiles(editorEl)) {
      // Only the executable world goes to the language server: oaths (.md)
      // and TypeScript. Java/Kotlin/Python/Ruby tabs are display-only.
      if (runs(file.uri)) seed[file.uri.replace(/^file:\/\/\//, '/')] = file.doc
    }
  }
  return seed
}

function lspClient(): LSPClient {
  if (sharedClient) return sharedClient
  const worker = new Worker(new URL('../lib/var-worker.ts', import.meta.url), { type: 'module' })
  const channel = new MessageChannel()
  worker.postMessage({ seed: collectPageSeed() }, [channel.port2])
  // MessagePort queues are disabled until either the `onmessage` property is
  // assigned or `.start()` is called explicitly — unlike a Worker's default
  // channel, which is implicitly active. workerTransport() attaches via
  // addEventListener (not `.onmessage=`) so it works unchanged for a Worker,
  // but a raw MessagePort like channel.port1 needs this explicit kick or
  // every message queued on it (i.e. every LSP response) is silently
  // dropped and requests hang until they time out.
  channel.port1.start()
  sharedClient = new LSPClient({
    notificationHandlers: { 'textDocument/publishDiagnostics': takeServerDiagnostics },
    extensions: [
      ...languageServerExtensions(),
      semanticTokens({
        legend: { tokenTypes: ['function', 'parameter'] },
        transform: joinStepParamTokens,
      }),
    ],
  }).connect(workerTransport(channel.port1))
  return sharedClient
}

// Transactions produced by replay are tagged so the auto-run listener can tell
// them apart from genuine user edits (a real user edit cancels an active
// replay — the user always wins).
const replayTxn = Annotation.define<boolean>()
const REPLAY_MS = 35 // default per-keystroke delay (overridable via <Editor replayMs>)

type ReplayState = {
  token: number
  timer?: ReturnType<typeof setTimeout>
  // Resolves the pending replayTo() promise. Called on completion AND on
  // cancellation — callers only need to know the replay is over, not why.
  settle?: () => void
}
const replays = new WeakMap<EditorView, ReplayState>()

function cancelReplay(view: EditorView): void {
  const r = replays.get(view)
  if (r) {
    r.token += 1
    if (r.timer) clearTimeout(r.timer)
    r.timer = undefined
    r.settle?.()
    r.settle = undefined
  }
}

const isReplaying = (view: EditorView): boolean => replays.get(view)?.settle !== undefined

// One keyboard-sized caret step from `cur` toward `target`: vertical
// line-by-line with the column carried along and clamped (like holding ↓/↑),
// then word-boundary hops within the target line (like holding ⌥←/⌥→),
// clamped so the caret lands exactly on the target.
function nextCaretStep(view: EditorView, cur: number, target: number): number {
  const doc = view.state.doc
  const curLine = doc.lineAt(cur)
  const targetLine = doc.lineAt(target)
  if (curLine.number !== targetLine.number) {
    const next = doc.line(curLine.number + (targetLine.number > curLine.number ? 1 : -1))
    return Math.min(next.from + (cur - curLine.from), next.to)
  }
  const forward = target > cur
  const hopped = view.moveByGroup(EditorSelection.cursor(cur), forward).head
  if (hopped === cur) return target // at a document edge — don't stall
  return forward ? Math.min(hopped, target) : Math.max(hopped, target)
}

// Scroll so that position is on screen with a few lines around it, in the
// editor and in the page: typing done for the reader is always in sight.
const keepInView = (pos: number) => EditorView.scrollIntoView(pos, { y: 'nearest', yMargin: 56 })

// Animate the live document into `target`, one keystroke per `delayMs` tick.
// Always diffs from the *current* doc, so manual edits (before or mid-replay)
// are respected. The returned promise settles when the replay reaches the
// target OR is cancelled/superseded — it never rejects.
async function replayTo(view: EditorView, target: string, delayMs: number): Promise<void> {
  cancelReplay(view)
  // Clicking the version button moved focus off the editor, which hides the
  // caret. Return focus so the moving cursor stays visible during replay.
  view.focus()
  const r = replays.get(view) ?? { token: 0 }
  replays.set(view, r)
  const token = r.token
  const ops = planReplay(view.state.doc.toString(), target)
  let i = 0
  const step = (): void => {
    const cur = replays.get(view)
    if (!cur || cur.token !== token) return // superseded or cancelled
    if (i >= ops.length) {
      cur.settle?.()
      cur.settle = undefined
      return
    }
    const op: ReplayOp = ops[i] as ReplayOp
    // Walk the caret to the edit location first — a visible arrow-key travel
    // instead of a teleport when the next edit is far from where it sits.
    // (A backspace-style delete sits *after* the char it removes.)
    const editCaret = op.kind === 'insert' ? op.at : op.at + 1
    const head = view.state.selection.main.head
    if (head !== editCaret) {
      const next = nextCaretStep(view, head, editCaret)
      view.dispatch({
        selection: { anchor: next },
        effects: [keepInView(next), setReplayCaret.of(next)],
        annotations: replayTxn.of(true),
      })
      cur.timer = setTimeout(step, delayMs)
      return
    }
    i++
    if (op.kind === 'insert') {
      const caret = op.at + op.text.length
      view.dispatch({
        changes: { from: op.at, insert: op.text },
        selection: { anchor: caret },
        effects: [keepInView(caret), setReplayCaret.of(caret)],
        annotations: replayTxn.of(true),
      })
    } else {
      view.dispatch({
        changes: { from: op.at, to: op.at + 1 },
        selection: { anchor: op.at },
        effects: [keepInView(op.at), setReplayCaret.of(op.at)],
        annotations: replayTxn.of(true),
      })
    }
    cur.timer = setTimeout(step, delayMs)
  }
  await new Promise<void>((resolve) => {
    r.settle = resolve
    step()
  })
  // Over, finished or not: unless another replay took over, the caret goes.
  if (!isReplaying(view)) view.dispatch({ effects: setReplayCaret.of(null) })
}

// `id` is what a page calls the version; `label` is what its button says.
type VersionData = { readonly id: string; readonly label: string; readonly doc: string }
// The mark on the oath's tab that says how the last run went. Kept and broken
// differ in shape and sign as well as colour (a tick in a circle, a cross in a
// square), so they read without colour; the words are for screen readers.
type OathBadge = {
  readonly el: Element
  readonly words: HTMLElement
  show(result: OathStatus | undefined): void
}
function makeOathBadge(): OathBadge {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  el.setAttribute('class', 'fe-badge')
  el.setAttribute('viewBox', '0 0 14 14')
  el.setAttribute('aria-hidden', 'true')
  el.innerHTML =
    '<circle class="fe-badge-wait" cx="7" cy="7" r="5.5"/>' +
    '<g class="fe-badge-kept"><circle cx="7" cy="7" r="7"/><path d="M3.6 7.3l2.3 2.3 4.5-4.9"/></g>' +
    '<g class="fe-badge-broken"><rect width="14" height="14"/><path d="M4 4l6 6M10 4l-6 6"/></g>'
  const words = document.createElement('span')
  words.className = 'sr-only'
  return {
    el,
    words,
    show(result) {
      if (result) el.setAttribute('data-result', result)
      else el.removeAttribute('data-result')
      words.textContent = result ? `, ${result}` : ''
    },
  }
}

type FileData = {
  readonly uri: string
  readonly doc: string
  // ≥2 entries when authored with <Version> children; undefined otherwise.
  readonly versions?: ReadonlyArray<VersionData>
}

// Reads this editor's own <File> children straight out of the live DOM —
// no more global group map keyed by a user-supplied string.
function readFiles(editorEl: HTMLElement): FileData[] {
  const out: FileData[] = []
  for (const fileEl of editorEl.querySelectorAll<HTMLElement>('[data-var-file]')) {
    const uri = fileEl.dataset.uri
    if (!uri) continue
    const versions = [...fileEl.querySelectorAll<HTMLElement>('[data-var-version]')].map((v) => ({
      id: v.dataset.id ?? v.dataset.label ?? '',
      label: v.dataset.label ?? '',
      doc: v.dataset.doc ?? '',
    }))
    const doc = versions.length > 0 ? (versions[0]?.doc ?? '') : (fileEl.dataset.doc ?? '')
    out.push({ uri, doc, versions: versions.length >= 2 ? versions : undefined })
  }
  // Where the page says to start: each versioned file holds the version the
  // start names for it, and a read-only copy holds the one its lead does.
  const start: Start = JSON.parse(editorEl.dataset.start ?? '{}')
  return out.map((f) => {
    const named = runs(f.uri) ? f : leadOf(out, f)
    const id = named && start[fileKey(named.uri)]
    const doc = f.versions?.find((v) => v.id === id)?.doc
    return doc === undefined ? f : { ...f, doc }
  })
}

// Only the oath and the TypeScript files run. A versioned file in another
// language is a read-only showcase: it follows the running file that has
// the same version ids, so every language's tabs tell the same story.
const runs = (uri: string): boolean => {
  const lang = langOfPath(uri)
  return lang === undefined || lang === 'ts'
}
const idsOf = (f: FileData): string => JSON.stringify(f.versions?.map((v) => v.id).sort())
// The running file a read-only copy follows: the TypeScript file with the same
// version ids. Where several have them, the one at the same place among its
// language's versioned files (the second Java file follows the second
// TypeScript one).
const leadOf = (files: ReadonlyArray<FileData>, f: FileData): FileData | undefined => {
  if (!f.versions || runs(f.uri)) return undefined
  const versionedIn = (lang: string | undefined): ReadonlyArray<FileData> =>
    files.filter((v) => v.versions && langOfPath(v.uri) === lang)
  const leads = versionedIn('ts').filter((v) => idsOf(v) === idsOf(f))
  const place = versionedIn(langOfPath(f.uri)).indexOf(f)
  return leads.find((v) => versionedIn('ts').indexOf(v) === place) ?? leads[0]
}

function filenameOf(uri: string): string {
  return uri.replace(/^file:\/\//, '').replace(/^.*\//, '')
}

function mountEditor(editorEl: HTMLElement): void {
  const files = readFiles(editorEl)
  if (files.length === 0) return

  const mount = editorEl.querySelector<HTMLElement>('.cm-mount')
  const tabsEl = editorEl.querySelector<HTMLElement>('.fe-tabs')
  if (!mount || !tabsEl) return

  const wantLineNumbers = mount.dataset.lineNumbers !== 'false'
  const wantFolding = mount.dataset.folding !== 'false'
  const wantSoftWrap = mount.dataset.softWrap === 'true'
  const wantDefine = mount.dataset.define !== 'false'
  const parsedMs = Number(mount.dataset.replayMs)
  const delayMs = Number.isFinite(parsedMs) && parsedMs > 0 ? parsedMs : REPLAY_MS

  // An editor with a <Say> script is guided: the pair offers each version when
  // the lesson calls for it, so the free-for-all version button stays away.
  const guided = editorEl.querySelector('.fe-say') !== null
  let pair: Pair | undefined

  const client = lspClient()
  const views = new Map<string, EditorView>()
  const panes = new Map<string, HTMLElement>() // uri -> wrapper div hosting that file's view
  const tabButtons = new Map<string, HTMLButtonElement>()
  let oathBadge: OathBadge | undefined
  let activeUri: string = files[0] ? files[0].uri : ''

  // The site-wide language choice decides which code tabs this editor shows.
  // Language-neutral files (the .md oath) are always visible; code files show
  // only when theirs is the effective language. TypeScript is special: it is
  // what actually executes, so its views stay mounted (hidden) in every mode,
  // and an editor with no files in the chosen language falls back to showing
  // its TypeScript ones rather than an empty tab row.
  const langsPresent = new Set(files.map((f) => langOfPath(f.uri)).filter((l) => l !== undefined))
  const effectiveLang = (): SiteLang => {
    const site = currentLang()
    return langsPresent.has(site) ? site : 'ts'
  }
  const fileVisible = (uri: string): boolean => {
    const lang = langOfPath(uri)
    return lang === undefined || lang === effectiveLang()
  }

  // The tab that stands for a file in the language on display: the file
  // itself, or the one at the same position among that language's files
  // (pharmacy.ts is Pharmacy.java to a Java reader).
  const shownUri = (uri: string): string => {
    if (fileVisible(uri)) return uri
    const lang = langOfPath(uri)
    const own = files.filter((f) => langOfPath(f.uri) === lang)
    const shown = files.filter((f) => langOfPath(f.uri) === effectiveLang())
    return shown[own.findIndex((f) => f.uri === uri)]?.uri ?? uri
  }

  // Debounced run across this editor's own files — each <Editor> instance is
  // now its own run unit; no global group-id lookup.
  let runTimer: ReturnType<typeof setTimeout> | undefined
  const scheduleRun = (): void => {
    if (runTimer) clearTimeout(runTimer)
    runTimer = setTimeout(() => {
      // Not while a file is being typed into for the reader: the caret
      // travelling between two edits is a pause long enough to run a file
      // that is half way, and the pair would take that result for the
      // reader's.
      if ([...views.values()].some(isReplaying)) scheduleRun()
      else void runNow()
    }, 300)
  }
  // Number of drifted paragraphs from the last run — drives the Accept button.
  let driftCount = 0
  // `update: true` accepts the current drift (snapshot-update semantics): the
  // run re-records the baseline instead of reporting drift.
  // Tell the page where this editor stands after a run — what the run made of
  // the oath, and which named version each versioned file now equals — so
  // content around the editor can follow along.
  const versioned = files.filter((f) => f.versions && runs(f.uri))
  // Types a version into a file for the reader.
  function applyVersion(uri: string, label: string): void {
    const file = files.find((f) => f.uri === uri)
    const view = views.get(uri)
    const doc = file?.versions?.find((v) => v.id === label)?.doc
    if (!view || doc === undefined) return
    const shown = shownUri(uri)
    if (fileVisible(shown)) showFile(shown, false)
    // In another language the reader looks at a read-only copy. Type the
    // change there, where they can watch it, and only then hand it to the
    // file that runs.
    const copy = shown === uri ? undefined : files.find((f) => f.uri === shown)
    const copyView = copy && views.get(copy.uri)
    const copyDoc = copy?.versions?.find((v) => v.id === label)?.doc
    if (!copyView || copyDoc === undefined) {
      void replayTo(view, doc, delayMs)
      return
    }
    void replayTo(copyView, copyDoc, delayMs).then(() => {
      // Not when the typing was cut short (the reader started over).
      if (copyView.state.doc.toString() !== copyDoc) return
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc } })
    })
  }
  const followLeads = (): void => {
    for (const f of files) {
      const lead = leadOf(files, f)
      const view = views.get(f.uri)
      const leadText = lead && views.get(lead.uri)?.state.doc.toString()
      // Not a copy that is being typed into: it catches up when that is done.
      if (!lead || !view || leadText === undefined || isReplaying(view)) continue
      const id = matchingVersion(lead.versions ?? [], leadText)
      const doc = f.versions?.find((v) => v.id === id)?.doc
      const old = view.state.doc.toString()
      if (doc === undefined || doc === old) continue
      // Change only what differs, and show it: a read-only file has no caret
      // to follow, so the changed text is scrolled into view and flashed.
      let from = 0
      while (from < old.length && from < doc.length && old[from] === doc[from]) from++
      let tail = 0
      while (
        tail < old.length - from &&
        tail < doc.length - from &&
        old[old.length - 1 - tail] === doc[doc.length - 1 - tail]
      )
        tail++
      const insert = doc.slice(from, doc.length - tail)
      view.dispatch({
        changes: { from, to: old.length - tail, insert },
        effects: [
          EditorView.scrollIntoView(from, { y: 'center' }),
          ...(insert.length > 0 ? [flashRange.of({ from, to: from + insert.length })] : []),
        ],
      })
    }
  }
  editorEl.dataset.versions = JSON.stringify(
    Object.fromEntries(versioned.map((f) => [fileKey(f.uri), f.versions?.map((v) => v.id)])),
  )
  const announce = (result: OathStatus | undefined, examples: number): void => {
    oathBadge?.show(result)
    const versions: Record<string, string> = {}
    for (const f of versioned) {
      const label = matchingVersion(f.versions ?? [], views.get(f.uri)?.state.doc.toString() ?? '')
      if (label !== undefined) versions[fileKey(f.uri)] = label
    }
    const state: RunState = { result, examples, drift: driftCount > 0, versions }
    editorEl.dataset.state = JSON.stringify(state)
    editorEl.dispatchEvent(new CustomEvent(EDITOR_STATE_EVENT, { detail: state, bubbles: true }))
    pair?.follow(state)
  }

  const runNow = async (update = false): Promise<void> => {
    const mdEntry = [...views.entries()].find(([u]) => u.endsWith('.md'))
    if (!mdEntry) return
    const [, mdView] = mdEntry
    const editors = [...views.entries()].map(([uri, v]) => ({
      uri,
      group: 'editor', // constant within this one call — groupRunInputs only needs a consistent value per call, nothing persists across calls
      source: v.state.doc.toString(),
    }))
    const [input] = groupRunInputs(editors, new Map([['editor', []]]))
    if (!input) return
    try {
      const { results, drifts, errors } = await runOath({
        oathPath: input.oathPath,
        varSource: input.varSource,
        stepFiles: input.stepFiles,
        update,
      })
      mdView.dispatch({ effects: [setRunResults.of(results), setDrift.of(drifts)] })
      driftCount = drifts.length
      renderDriftBtn()
      announce(oathStatus(results, errors), results.examples.length)
    } catch (err) {
      mdView.dispatch({
        effects: [
          setRunResults.of({
            version: 3,
            oathPath: input.oathPath,
            sourceHash: hashSource(input.varSource),
            examples: [
              {
                name: 'error',
                status: 'failed',
                lines: [1],
                failure: { line: 1, message: String(err), stack: String(err) },
              },
            ],
          }),
          setDrift.of([]),
        ],
      })
      driftCount = 0
      renderDriftBtn()
      announce('broken', 0)
    }
  }

  // Cycling version button — one per editor, floating in the mount's top-right
  // corner. It always advertises the *next* version of the active file
  // (wrapping), and clicking it types that version into the view via replay.
  // While the replay runs the button is disabled and keeps the clicked label
  // with a spinner to its left; it only advances to advertise the following
  // version once the replay settles (finished or cancelled by a user edit).
  const versionIndex = new Map<string, number>() // uri -> last applied version
  let busyUri: string | null = null // uri whose replay is in flight, if any
  const versionBtn = document.createElement('button')
  versionBtn.type = 'button'
  versionBtn.className =
    'fe-version-btn absolute top-2 right-2 z-10 px-2 py-0.5 font-mono text-[12px] rounded-none border border-line bg-surface text-ink cursor-pointer hover:bg-raised disabled:opacity-60 disabled:cursor-default disabled:hover:bg-surface'
  // The file the version button types into: the open one, or the running file
  // a showcase follows.
  const versionUri = (): string => {
    const active = files.find((f) => f.uri === activeUri)
    return (active && leadOf(files, active)?.uri) ?? activeUri
  }
  const activeVersions = (): ReadonlyArray<VersionData> | undefined =>
    files.find((f) => f.uri === versionUri())?.versions

  function renderVersionBtn(): void {
    const versions = guided ? undefined : activeVersions()
    if (!versions) {
      versionBtn.style.display = 'none'
      return
    }
    versionBtn.style.display = ''
    const busy = busyUri === versionUri()
    versionBtn.disabled = busy
    const cur = versionIndex.get(versionUri()) ?? 0
    // Busy: the version being typed (already stored in versionIndex).
    // Idle: the next one, wrapping.
    const label = versions[busy ? cur : (cur + 1) % versions.length]?.label ?? ''
    const children: Node[] = []
    if (busy) {
      const spinner = document.createElement('span')
      spinner.className =
        'inline-block w-3 h-3 mr-1.5 align-[-1px] rounded-full border-2 border-current border-t-transparent animate-spin'
      spinner.setAttribute('aria-hidden', 'true')
      children.push(spinner)
    }
    children.push(document.createTextNode(label))
    versionBtn.replaceChildren(...children)
  }

  versionBtn.addEventListener('click', () => {
    const versions = activeVersions()
    const uri = versionUri()
    const view = views.get(uri)
    if (!versions || !view || busyUri === uri) return
    const next = ((versionIndex.get(uri) ?? 0) + 1) % versions.length
    versionIndex.set(uri, next)
    busyUri = uri
    renderVersionBtn()
    void replayTo(view, versions[next]?.doc ?? '', delayMs).then(() => {
      // Another file's replay may have taken over the flag in the meantime.
      if (busyUri === uri) busyUri = null
      renderVersionBtn()
    })
  })

  // Drift affordance — a floating button in the mount's bottom-right that
  // appears only when the last run reported drift. Clicking it accepts the
  // drift (re-runs in update mode), re-recording the in-memory baseline so the
  // now-prose paragraph is no longer flagged.
  const driftBtn = document.createElement('button')
  driftBtn.type = 'button'
  driftBtn.className =
    'fe-drift-btn absolute bottom-2 right-2 z-10 px-2 py-0.5 font-mono text-[12px] rounded-none border border-line bg-surface text-ink cursor-pointer hover:bg-raised'
  driftBtn.style.display = 'none'
  function renderDriftBtn(): void {
    if (driftCount > 0) {
      driftBtn.style.display = ''
      driftBtn.textContent = `⚠ ${driftCount} drifted — Accept as prose`
    } else {
      driftBtn.style.display = 'none'
    }
  }
  driftBtn.addEventListener('click', () => {
    void runNow(true)
  })

  function showFile(uri: string, focus = true): void {
    activeUri = uri
    for (const [u, pane] of panes) pane.style.display = u === uri ? '' : 'none'
    for (const [u, btn] of tabButtons) btn.setAttribute('aria-selected', String(u === uri))
    renderVersionBtn()
    pair?.refresh()
    if (focus) views.get(uri)?.focus()
  }

  // Applies the current site language: hide/show code tabs, and if the active
  // tab just vanished, jump to the same-position file of the new language
  // (steps file → steps file, library → library), falling back to the oath.
  function applySiteLang(): void {
    const eff = effectiveLang()
    for (const file of files) {
      const btn = tabButtons.get(file.uri)
      if (btn) btn.style.display = fileVisible(file.uri) ? '' : 'none'
    }
    const activeLang = langOfPath(activeUri)
    if (activeLang !== undefined && activeLang !== eff) {
      const oldGroup = files.filter((f) => langOfPath(f.uri) === activeLang)
      const newGroup = files.filter((f) => langOfPath(f.uri) === eff)
      const index = Math.max(
        0,
        oldGroup.findIndex((f) => f.uri === activeUri),
      )
      const next = newGroup[Math.min(index, newGroup.length - 1)] ?? files[0]
      if (next) showFile(next.uri, false)
    }
    pair?.refresh()
  }

  // Re-run (debounced) on every edit — shared across every file in this
  // editor, since editing *any* of them should reschedule the run. A real
  // user edit cancels an active replay for that view (the user always wins);
  // replay-produced edits don't.
  const autoRun = EditorView.updateListener.of((u) => {
    if (!u.docChanged) return
    const isReplay = u.transactions.some((tr) => tr.annotation(replayTxn))
    if (!isReplay) cancelReplay(u.view)
    followLeads()
    scheduleRun()
  })

  // The language-neutral .md oath (langOfPath → undefined) is Markdown; every
  // SiteLang resolves through CM_LANGUAGE, which is exhaustive by construction
  // (a missing port is a type error there and a failing test in the CI gate).
  const languageExt = (uri: string): Extension => {
    const lang = langOfPath(uri)
    return lang === undefined ? markdownHighlight() : CM_LANGUAGE[lang]()
  }

  for (const file of files) {
    const fileLang = langOfPath(file.uri)
    const language = languageExt(file.uri)
    // basicSetup bundles the line-number and fold gutters. When either is
    // turned off we can't subtract from it, so drop to minimalSetup and add
    // back only the gutters that are wanted.
    const setup: Extension =
      wantLineNumbers && wantFolding
        ? basicSetup
        : [minimalSetup, wantLineNumbers ? lineNumbers() : [], wantFolding ? foldGutter() : []]
    const ext = [
      setup,
      language,
      varEditorThemeExt(),
      varTokenTheme,
      autoRun,
      flashExtension(),
      replayCaret(),
    ]
    if (fileLang === undefined || fileLang === 'ts') {
      // Oaths and TypeScript get the language server (diagnostics, semantic
      // tokens). The other languages are read-only showcases of the same
      // steps — the TypeScript files keep executing underneath.
      ext.push(client.plugin(file.uri), serverDiagnostics())
    } else {
      ext.push(EditorState.readOnly.of(true), EditorView.editable.of(false))
    }
    if (fileLang === undefined) {
      ext.push(wantSoftWrap ? softWrap() : [], varRunExtension(), exampleBoundaries())
      if (wantDefine) {
        const generate: GenerateSnippet = (text, position) =>
          client.request('var/generateSnippet', { text, uri: file.uri, position }) as Promise<{
            fullCode: string
            expression: string
          }>
        // The step is generated into the TypeScript steps file, the one
        // that runs, and its tab is opened.
        const stepsFile = files.find((f) => f.uri.endsWith('.steps.ts'))
        const stepsView = () => (stepsFile && views.get(stepsFile.uri)) ?? null
        // A reader of another language looks at a read-only copy, and a
        // generated step is TypeScript. Where the steps file has a version
        // named `defined`, that reader gets it: all at once, as a generated
        // step arrives, and their copy follows and flashes what is new.
        const instead = (): boolean => {
          if (effectiveLang() === 'ts') return false
          const lead = stepsFile && views.get(stepsFile.uri)
          const doc = stepsFile?.versions?.find((v) => v.id === 'defined')?.doc
          if (stepsFile && lead && doc !== undefined) {
            lead.dispatch({ changes: { from: 0, to: lead.state.doc.length, insert: doc } })
            followLeads()
            showFile(shownUri(stepsFile.uri))
          }
          return true
        }
        const defined = (): void => {
          if (stepsFile) showFile(stepsFile.uri)
        }
        ext.push(stepGenAffordance({ generate, stepsView, instead, defined }))
      }
    }
    // CodeMirror's own base theme sets `.cm-editor { display: flex !important }`
    // (to protect its internal layout from outer CSS), which beats a plain
    // (non-!important) inline `display: none` on view.dom directly — so hide a
    // wrapper pane around the view instead of the view's own root element.
    const pane = document.createElement('div')
    pane.style.display = file.uri === activeUri ? '' : 'none'
    mount.appendChild(pane)
    const view = new EditorView({ doc: file.doc, extensions: ext, parent: pane })
    views.set(file.uri, view)
    panes.set(file.uri, pane)

    const tabBtn = document.createElement('button')
    tabBtn.type = 'button'
    tabBtn.className =
      'fe-tab relative top-px -mb-px px-[14px] py-[7px] font-mono font-semibold text-[13px] leading-none bg-transparent border border-line-subtle rounded-none text-ink/60 cursor-pointer hover:text-ink hover:bg-raised aria-selected:text-ink aria-selected:bg-[var(--ed-bg)] aria-selected:border-b-[var(--ed-bg)]'
    tabBtn.setAttribute('role', 'tab')
    tabBtn.setAttribute('aria-selected', String(file.uri === activeUri))
    tabBtn.textContent = filenameOf(file.uri)
    if (file.uri.endsWith('.md') && oathBadge === undefined) {
      oathBadge = makeOathBadge()
      tabBtn.append(oathBadge.el, oathBadge.words)
    }
    tabBtn.addEventListener('click', () => showFile(file.uri))
    tabButtons.set(file.uri, tabBtn)
    tabsEl.appendChild(tabBtn)
  }

  mount.appendChild(versionBtn)
  mount.appendChild(driftBtn)
  // What the pair points at a tab with: a flag above it. The tab itself keeps
  // its look, so it never passes for the open one.
  const flag = document.createElement('div')
  flag.className = 'fe-flag'
  flag.textContent = 'Open this file'
  flag.setAttribute('aria-hidden', 'true') // the pair says it in words too
  flag.hidden = true
  tabsEl.appendChild(flag)
  let pointed: string | undefined
  const placeFlag = (): void => {
    const btn = pointed === undefined ? undefined : tabButtons.get(pointed)
    flag.hidden = btn === undefined
    if (!btn) return
    flag.style.left = `${btn.offsetLeft + btn.offsetWidth / 2}px`
    flag.style.top = `${btn.offsetTop}px`
  }
  if (guided) window.addEventListener('resize', placeFlag)
  // On a development server a guided editor is pinned: the address carries
  // where the tutorial stands, and a reload comes back to it. Put the files
  // and the tab back here; the pair takes the rest.
  const pinned = import.meta.env.DEV && guided ? parsePin(location.hash) : undefined
  if (pinned) {
    for (const f of versioned) {
      const doc = f.versions?.find((v) => v.id === pinned[fileKey(f.uri)])?.doc
      const view = views.get(f.uri)
      if (view && doc !== undefined && doc !== view.state.doc.toString()) {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc } })
      }
    }
    const tab = files.find((f) => filenameOf(f.uri) === pinned.tab && fileVisible(f.uri))
    if (tab) showFile(tab.uri, false)
  }
  // The <Say> children: a pair under the editor that talks the reader through
  // a tutorial (scripts/editor-pair.ts). It needs these few things done here.
  pair = mountPair(editorEl, {
    uriOf: (name) =>
      name === undefined
        ? files.find((f) => f.uri.endsWith('.md'))?.uri
        : files.find((f) => filenameOf(f.uri) === name)?.uri,
    nameOf: filenameOf,
    activeUri: () => activeUri,
    shownUri,
    apply: applyVersion,
    pointAt(uri) {
      pointed = uri
      placeFlag()
    },
    pinned: () => pinned,
    pin(at) {
      if (import.meta.env.DEV) history.replaceState(null, '', `#${formatPin(at)}`)
    },
    // Every file back to how the page had it, and the first tab open.
    reset() {
      for (const file of files) {
        const view = views.get(file.uri)
        if (!view) continue
        cancelReplay(view)
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: file.doc } })
      }
      const first = files.find((f) => fileVisible(f.uri))
      if (first) showFile(first.uri, false)
    },
  })
  renderVersionBtn()
  applySiteLang()
  onLangChange(applySiteLang)
  scheduleRun()
}

function mountAll(): void {
  for (const el of document.querySelectorAll<HTMLElement>('.file-editor')) {
    if (el.dataset.mounted) continue
    el.dataset.mounted = 'true'
    mountEditor(el)
  }
}

mountAll()
