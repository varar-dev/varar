import {
  addStep,
  type Doc,
  diffExpressions,
  expressionSegments,
  findSites,
  inferStepRole,
  type PlannedStep,
  plan,
  type Reference,
  referenceOf,
  renderExpressionForSite,
  type Span,
  type StepKind,
  slugify,
} from '@varar/core'
import {
  createTypeScriptSnippetEmitter,
  emitterForLanguage,
  generateSnippet,
  languageIdForPath,
  type MatchRef,
  type SnippetEmitter,
  type WorkspaceIndex,
} from '@varar/language'
import type {
  ExampleRange,
  GenerateSnippetResult,
  HandlerSync,
  PlanParamFate,
  PlanRenameResult,
  Position,
  Range,
  RenderTextResult,
  StepAtMatch,
  StepAtResult,
  StepGlob,
} from './protocol.ts'
import type { Store } from './store.ts'
import { uriToPath } from './uri.ts'

type HoverParams = { readonly uri: string; readonly position: Position }
type HoverResult = { readonly contents: string } | null

type DefinitionParams = HoverParams
type LocationLink = {
  readonly originSelectionRange: Range
  readonly targetUri: string
  readonly targetRange: Range
  readonly targetSelectionRange: Range
}
type DefinitionResult = ReadonlyArray<LocationLink>

type Diagnostic = {
  readonly code: string
  readonly severity: 'error' | 'warning'
  readonly message: string
  readonly range: { readonly start: Position; readonly end: Position }
  // The diagnostic's fix, as an edit to another file (a near miss's fix edits
  // the step definition). Sent as the LSP diagnostic's `data`, which the client
  // hands back with a code-action request, so the server needs no lookup.
  readonly data?: DiagnosticFix
}

// Insert `newText` at `range` in the document at `uri`.
export type DiagnosticFix = {
  readonly uri: string
  readonly range: { readonly start: Position; readonly end: Position }
  readonly newText: string
}

// Ready-to-apply edit for the Rename refactor. The client just turns these
// into a WorkspaceEdit and calls applyEdit.
type RenameEdit = { readonly uri: string; readonly range: Range; readonly newText: string }

type RenameStepResult =
  | {
      readonly ok: true
      // The expression-literal edit covers ONLY the inside of the surrounding
      // quotes — i.e. `expressionInnerRange` excludes the quote characters,
      // so the client doesn't have to know which quote style the source used.
      readonly stepDef: {
        readonly uri: string
        readonly expressionInnerRange: Range
        readonly newExpression: string
      }
      readonly sites: ReadonlyArray<RenameEdit>
    }
  | { readonly ok: false; readonly error: string }

type RenameStepParams = HoverParams & { readonly newName: string }

// `textDocument/prepareRename`: what the client's rename box starts with — the
// sentence in an oath, or the expression (inside its quotes) in a step file.
type PrepareRenameResult = { readonly range: Range; readonly placeholder: string } | null

// `textDocument/rename`: every edit, or why there are none. Unlike the custom
// var/planRename flow, a standard client cannot prompt, so this refuses
// anything that needs an answer from the author.
type RenameResult =
  | { readonly ok: true; readonly edits: ReadonlyArray<RenameEdit> }
  | { readonly ok: false; readonly error: string }

type CompletionItem = {
  readonly label: string
  readonly insertText: string
  readonly filterText: string
  readonly range: Range
}

type CompletionParams = HoverParams & { readonly linePrefix: string }

type Handlers = {
  hover(params: HoverParams): HoverResult
  definition(params: DefinitionParams): DefinitionResult
  diagnosticsFor(uri: string): ReadonlyArray<Diagnostic>
  generateSnippet(params: {
    readonly text: string
    readonly uri?: string
    readonly position?: Position
  }): GenerateSnippetResult
  stepGlobs(): ReadonlyArray<StepGlob>
  examples(uri: string): ReadonlyArray<ExampleRange>
  stepAt(params: HoverParams): StepAtResult
  renameStep(params: RenameStepParams): RenameStepResult
  planRename(params: RenameStepParams): PlanRenameResult
  prepareRename(params: HoverParams): PrepareRenameResult
  rename(params: RenameStepParams): RenameResult
  renderExpressionText(params: {
    readonly expression: string
    readonly values: ReadonlyArray<string>
    // The site being rewritten: the expression it matches today and the text
    // it says. Required to write an optional or alternation group the way
    // this sentence writes it, and to verify the result still matches.
    readonly oldExpression: string
    readonly oldText: string
  }): RenderTextResult
  completions(params: CompletionParams): ReadonlyArray<CompletionItem>
}

export function buildHandlers(store: Store): Handlers {
  const handlers: Handlers = {
    hover({ uri, position }) {
      // A reference block (ADR 0016) is never a matched step, so the two
      // lookups cannot both hit; the reference goes first because it is the
      // cheaper miss.
      const at = findReferenceAt(store, uri, position)
      if (at) return referenceHover(store.index(), at)
      const m = findMatchAt(store, uri, position)
      if (!m) return null
      const contents = `\`"${m.stepDef.expression}"\` at ${m.stepDef.file}:${m.stepDef.expressionRange.start.line}`
      return { contents }
    },
    definition({ uri, position }) {
      const at = findReferenceAt(store, uri, position)
      if (at) return referenceDefinition(store.index(), at)
      const m = findMatchAt(store, uri, position)
      if (!m) return []
      const targetRange = toLspRange(m.stepDef.expressionRange)
      return [
        {
          // originSelectionRange tells the editor which area to underline on
          // cmd-hover; without it, only the word under the cursor is shown.
          originSelectionRange: toLspRange(m.range),
          targetUri: `file://${m.stepDef.file}`,
          targetRange,
          targetSelectionRange: targetRange,
        },
      ]
    },
    diagnosticsFor(uri) {
      const path = uriToPath(uri)
      return store
        .index()
        .diagnostics.filter((d) => d.oathPath === path)
        .map((d) => ({
          code: d.code,
          severity: d.severity,
          message: d.message,
          range: d.range,
          ...(d.fix
            ? {
                data: { uri: `file://${d.fix.file}`, range: d.fix.range, newText: d.fix.newText },
              }
            : {}),
        }))
    },
    generateSnippet({ text, uri, position }) {
      // Use the live index registry so custom parameter types declared in
      // *.steps.ts surface in the generated expression.
      // When both uri and position are supplied, infer the role from the
      // neighbouring matched steps in the same file. The lookup is file-scoped:
      // the workspace index does not expose example/heading boundaries, so steps
      // from other examples in the same .md are included. That is an
      // accepted approximation — inferStepRole inspects only whether any
      // steps follow, and the snippet always offers the other role commented
      // out, so a wrong guess is one keystroke to fix.
      const role =
        uri !== undefined && position !== undefined
          ? inferStepRole(neighbourRolesForSelection(store, uri, position))
          : undefined
      const language = snippetLanguageFor(store.stepGlobs(), store.stepPaths())
      const emitter = emitterForLanguage(language)
      const template = store.snippetTemplate(language)
      const snippet = generateSnippet(text, store.index().registry, {
        snippetEmitter: emitter,
        ...(template !== undefined ? { template } : {}),
        ...(role !== undefined ? { role } : {}),
      })
      return { fullCode: snippet.fullCode, expression: snippet.expression, language }
    },
    examples(uri) {
      const planned = store.index().oaths.get(uriToPath(uri))
      if (!planned) return []
      return planned.plan.examples.map((ex) => ({
        range: {
          start: { line: ex.span.startLine - 1, character: 0 },
          end: { line: ex.span.endLine - 1, character: 0 },
        },
      }))
    },
    stepGlobs() {
      return store.stepGlobs().map((glob) => {
        const language = languageForPath(glob)
        return language === undefined ? { glob } : { glob, language }
      })
    },
    renameStep({ uri, position, newName }) {
      const prepared = prepareRename(store, uri, position, newName)
      if (!prepared.ok) return prepared
      const { stepAt, newExpression, diff } = prepared

      // Phase 3 supports only the literal-only path; adding/removing/typed-
      // changing a parameter is the Phase 4 territory.
      const offending = diff.paramFates.find((f) => f.kind !== 'kept')
      if (offending) {
        const verb = offending.kind === 'added' ? 'adding a parameter' : 'removing a parameter'
        return {
          ok: false,
          error: `Rename across ${verb} isn't supported yet — coming soon.`,
        }
      }

      // Build the cascade. The step-def edit uses the inner range (no quotes);
      // each matched site gets its substring rebuilt from the new expression
      // with the existing captured values spliced back in order.
      //
      // A site is rebuilt from its own text, not from the expression's source:
      // an optional or alternation group must be written the way THIS sentence
      // writes it, and the result is re-matched before it is offered. A rename
      // that cannot do that for some site fails whole rather than writing a
      // sentence that matches nothing — the assertion would not fail, it would
      // stop existing.
      const sites: RenameEdit[] = []
      for (const m of stepAt.matches) {
        const rebuilt = renderExpressionForSite({
          oldExpression: stepAt.expression,
          oldText: m.text,
          newExpression,
          values: m.paramValues,
          registry: store.index().registry,
        })
        if (!rebuilt.ok) {
          return { ok: false, error: `Rename would break ${m.uri}: ${rebuilt.reason}` }
        }
        sites.push({ uri: m.uri, range: m.range, newText: rebuilt.text })
      }

      return {
        ok: true,
        stepDef: {
          uri: stepAt.stepDefUri,
          expressionInnerRange: innerRange(stepAt.expressionRange),
          newExpression,
        },
        sites,
      }
    },
    stepAt({ uri, position }) {
      return resolveStepAt(store, uri, position)
    },
    planRename({ uri, position, newName }) {
      const prepared = prepareRename(store, uri, position, newName)
      if (!prepared.ok) return prepared
      const { stepAt, newExpression, diff } = prepared

      // Enrich each fate with the OLD and NEW parameter names so the client
      // can produce a clearer prompt (e.g. "{string} → {airport}").
      const oldParams = diff.oldSegments.filter((s) => s.kind === 'param')
      const newParams = diff.newSegments.filter((s) => s.kind === 'param')
      const paramFates: PlanParamFate[] = diff.paramFates.map((f) => {
        if (f.kind === 'kept') {
          return {
            kind: 'kept',
            oldIndex: f.oldIndex,
            newIndex: f.newIndex,
            oldName: (oldParams[f.oldIndex] as { name: string }).name,
            newName: (newParams[f.newIndex] as { name: string }).name,
            nameUnchanged: f.nameUnchanged,
          }
        }
        if (f.kind === 'added') {
          return { kind: 'added', newIndex: f.newIndex, name: f.name }
        }
        return {
          kind: 'removed',
          oldIndex: f.oldIndex,
          name: (oldParams[f.oldIndex] as { name: string }).name,
        }
      })

      // Phase 5: also sync the TS handler signature when we have its source.
      const stepDefRecord = store
        .index()
        .stepDefs.find(
          (d) => d.expression === stepAt.expression && `file://${d.file}` === stepAt.stepDefUri,
        )
      // Handler-signature sync is now per-language: each dialect's
      // SnippetEmitter (TypeScript/Python/Java/Kotlin) knows its own param
      // shape, so sync fires for any step def whose handlerParams were
      // extracted, not just TypeScript's.
      const syncable = stepDefRecord?.handlerParams !== undefined
      const handlerSync = syncable
        ? buildHandlerSync({
            stepDefUri: stepAt.stepDefUri,
            old: stepDefRecord.handlerParams,
            paramFates: diff.paramFates,
            newExpressionParams: diff.newSegments
              .filter((s) => s.kind === 'param')
              .map((s) => (s as { name: string }).name),
            registry: store.index().registry,
            snippetEmitter: emitterForLanguage(languageIdForPath(stepDefRecord.file)),
          })
        : undefined

      return {
        ok: true,
        oldExpression: stepAt.expression,
        newExpression,
        paramFates,
        stepDef: {
          uri: stepAt.stepDefUri,
          expressionInnerRange: innerRange(stepAt.expressionRange),
        },
        matches: stepAt.matches.map((m) => ({
          uri: m.uri,
          range: m.range,
          paramValues: m.paramValues,
          text: m.text,
        })),
        captured: capturedBy(store, newExpression, stepAt.matches),
        handlerSync,
      }
    },
    renderExpressionText({ expression, values, oldExpression, oldText }) {
      const rendered = renderExpressionForSite({
        oldExpression,
        oldText,
        newExpression: expression,
        values,
        registry: store.index().registry,
      })
      return rendered.ok ? { ok: true, text: rendered.text } : { ok: false, error: rendered.reason }
    },
    completions({ uri, position, linePrefix }) {
      // Only offer completions in var oath docs (those matched by the `vars`
      // globs). .steps.ts gets its own TS completions from the TypeScript
      // service, and ordinary markdown is left alone.
      if (!store.isDoc(uriToPath(uri))) return []

      // Compute the replace range: from the first non-whitespace character of
      // the current line to the cursor. No Given/When/Then heuristics — if
      // the user wants narration kept around the inserted snippet, they
      // either insert it after typing or edit the result.
      const leadingWs = linePrefix.length - linePrefix.trimStart().length
      const range: Range = {
        start: { line: position.line, character: leadingWs },
        end: position,
      }

      const registry = store.index().registry
      const items: CompletionItem[] = []
      for (const step of registry.steps) {
        items.push({
          label: step.expression,
          insertText: buildSnippet(step.expression, registry),
          // filterText is what VSCode matches the user's typed prefix against.
          // We use the literal portions joined so typing words from the
          // sentence matches the suggestion.
          filterText: expressionLiteralText(step.expression, registry),
          range,
        })
      }
      return items
    },
    prepareRename({ uri, position }) {
      const stepAt = resolveStepAt(store, uri, position)
      if (!stepAt) return null
      if (store.isDoc(uriToPath(uri))) {
        const here = stepAt.matches.filter((m) => m.uri === uri)
        const m = here.find((m) => contains(m.range, position)) ?? here[0]
        return m ? { range: m.range, placeholder: m.text } : null
      }
      return { range: innerRange(stepAt.expressionRange), placeholder: stepAt.expression }
    },
    rename(params) {
      const plan = handlers.planRename(params)
      if (!plan.ok) return plan
      const { newExpression } = plan

      // A new parameter, or one whose type changed, needs a value per sentence
      // that only the author can give. A standard rename has no way to ask.
      for (const fate of plan.paramFates) {
        if (fate.kind === 'added') {
          return {
            ok: false,
            error: `Renaming to "${newExpression}" adds {${fate.name}}, and every sentence needs a value for it, which a plain rename can't ask for.`,
          }
        }
        if (fate.kind === 'kept' && !fate.nameUnchanged) {
          return {
            ok: false,
            error: `Renaming to "${newExpression}" changes {${fate.oldName}} to {${fate.newName}}, and every sentence needs a new value for it, which a plain rename can't ask for.`,
          }
        }
      }

      // Explanation the new expression would turn into examples (#120). The
      // VS Code flow asks; this one refuses and says where.
      if (plan.captured.length > 0) {
        const where = plan.captured
          .map((c) => `${uriToPath(c.uri)}:${c.range.start.line + 1}`)
          .join(', ')
        return {
          ok: false,
          error: `"${newExpression}" would also match ${plan.captured.length === 1 ? 'a sentence that is' : `${plan.captured.length} sentences that are`} explanation today, making ${plan.captured.length === 1 ? 'it an example' : 'them examples'}: ${where}. Reword ${plan.captured.length === 1 ? 'it' : 'them'} first, or choose another expression.`,
        }
      }

      // Every surviving parameter keeps its value; a removed one is dropped.
      const kept = plan.paramFates
        .flatMap((f) => (f.kind === 'kept' ? [f] : []))
        .sort((a, b) => a.newIndex - b.newIndex)
      const edits: RenameEdit[] = [
        { uri: plan.stepDef.uri, range: plan.stepDef.expressionInnerRange, newText: newExpression },
      ]
      if (plan.handlerSync) edits.push(plan.handlerSync)
      for (const m of plan.matches) {
        const rebuilt = renderExpressionForSite({
          oldExpression: plan.oldExpression,
          oldText: m.text,
          newExpression,
          values: kept.map((f) => m.paramValues[f.oldIndex] ?? ''),
          registry: store.index().registry,
        })
        if (!rebuilt.ok) {
          return { ok: false, error: `Rename would break ${uriToPath(m.uri)}: ${rebuilt.reason}` }
        }
        edits.push({ uri: m.uri, range: m.range, newText: rebuilt.text })
      }
      return { ok: true, edits }
    },
  }
  return handlers
}

// Language of a path or glob for user-facing decisions: tsx folds into
// typescript. This is the classification `var/stepGlobs` sends to clients,
// so they never need their own path→language knowledge.
function languageForPath(path: string): string | undefined {
  const id = languageIdForPath(path)
  if (id === undefined) return undefined
  return id === 'typescript-tsx' ? 'typescript' : id
}

// The user-approved snippet-language selection: languages configured in
// config.steps (by glob extension, config order, tsx folded into
// typescript); a single configured language wins outright; with several,
// the language owning the most indexed step files wins; ties break to the
// FIRST configured language. No recognizable language -> typescript.
function snippetLanguageFor(
  stepGlobs: ReadonlyArray<string>,
  stepPaths: ReadonlyArray<string>,
): string {
  const configured: string[] = []
  for (const glob of stepGlobs) {
    const language = languageForPath(glob)
    if (language !== undefined && !configured.includes(language)) configured.push(language)
  }
  if (configured.length === 0) return 'typescript'
  if (configured.length === 1) return configured[0] as string
  const counts = new Map<string, number>()
  for (const path of stepPaths) {
    const language = languageForPath(path)
    if (language === undefined) continue
    counts.set(language, (counts.get(language) ?? 0) + 1)
  }
  let best = configured[0] as string
  let bestCount = counts.get(best) ?? 0
  for (const language of configured.slice(1)) {
    const count = counts.get(language) ?? 0
    if (count > bestCount) {
      best = language
      bestCount = count
    }
  }
  return best
}

function findMatchAt(store: Store, uri: string, position: Position): MatchRef | undefined {
  const path = uriToPath(uri)
  // LSP positions are 0-based; the workspace index stores 1-based line/col.
  const pos: Position = { line: position.line + 1, character: position.character + 1 }
  return store.index().matches.find((m) => {
    if (m.oathPath !== path) return false
    return contains(m.range, pos)
  })
}

// The reference block (ADR 0016) under the cursor, if the cursor is on one: the
// link-only candidate whose primary block contains the position. The index
// keeps every oath's parsed document, so this is a lookup, not a parse.
type ReferenceAt = {
  readonly reference: Reference
  readonly doc: Doc
  readonly span: Span
  // The block as the author wrote it, for display — `referenceOf` resolves
  // the target to a workspace path, which is not what they typed.
  readonly written: string
}

function findReferenceAt(store: Store, uri: string, position: Position): ReferenceAt | undefined {
  const planned = store.index().oaths.get(uriToPath(uri))
  if (!planned) return undefined
  const pos: Position = { line: position.line + 1, character: position.character + 1 }
  for (const ex of planned.doc.examples) {
    const primary = ex.body[0]
    if (!primary || !('text' in primary) || !contains(spanRange(primary.span), pos)) continue
    const reference = referenceOf(primary.text, planned.doc.path)
    if (!reference) return undefined
    return { reference, doc: planned.doc, span: primary.span, written: primary.text.trim() }
  }
  return undefined
}

// The same resolution plan() uses: a same-file reference resolves against the
// document itself, anything else against the workspace.
function referenceTarget(index: WorkspaceIndex, at: ReferenceAt): Doc | undefined {
  return at.reference.path === at.doc.path ? at.doc : index.workspace.docs.get(at.reference.path)
}

// Go-to-definition on a reference block lands on the heading it names — or on
// the top of the file for a whole-file reference. An ambiguous anchor yields
// one link per heading, so the editor peeks them all rather than picking one.
// A target that does not exist yields nothing: reference-not-found is already
// a diagnostic on the block.
function referenceDefinition(index: WorkspaceIndex, at: ReferenceAt): DefinitionResult {
  const target = referenceTarget(index, at)
  if (!target) return []
  const originSelectionRange = toLspRange(spanRange(at.span))
  const targetUri = `file://${target.path}`
  const top: Range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }
  const ranges =
    at.reference.slug === ''
      ? [top]
      : sectionHeadings(target, at.reference.slug).map((h) => toLspRange(spanRange(h.span)))
  return ranges.map((range) => ({
    originSelectionRange,
    targetUri,
    targetRange: range,
    targetSelectionRange: range,
  }))
}

// Hover on a reference block shows the steps it splices in, resolved through
// any nested references — ADR 0016's case for references is that the reader
// must see the setup, and this keeps that true at the point of use without
// opening the other file.
function referenceHover(index: WorkspaceIndex, at: ReferenceAt): HoverResult {
  const target = referenceTarget(index, at)
  if (!target) return null
  const { slug } = at.reference
  const headings = slug === '' ? [] : sectionHeadings(target, slug)
  const title = slug === '' ? basenamePosix(target.path) : (headings[0]?.text ?? `#${slug}`)
  const lines = [`**${title}** · \`${linkTarget(at.written)}\``, '']
  // An ambiguous anchor splices nothing in (it is an error on the block), so
  // previewing "both" sections would show steps that never run.
  if (headings.length > 1) {
    lines.push(
      `_Ambiguous: ${headings.length} headings share this anchor (lines ${headings
        .map((h) => h.span.startLine)
        .join(', ')}), so nothing is spliced in._`,
    )
    return { contents: lines.join('\n') }
  }
  const steps = sectionSteps(index, target, slug)
  if (steps.length === 0) lines.push('_Contributes no steps._')
  steps.forEach((step, i) => {
    // A step a nested reference pulled in from a third file says so.
    const from =
      step.docPath !== undefined && step.docPath !== target.path
        ? ` — from \`${relativePosix(dirnamePosix(target.path), step.docPath)}\``
        : ''
    lines.push(`${i + 1}. ${step.text}${from}`)
  })
  return { contents: lines.join('\n') }
}

// The steps a reference splices in, resolved the way plan() resolves them —
// nested references included. The section is consumed (that is what being
// referenced means), so the index's plan of the target holds no example for
// it; planning the target as if nothing referenced it gives the section back.
// Header-bound rows are left out, as the splice leaves them out.
function sectionSteps(
  index: WorkspaceIndex,
  target: Doc,
  slug: string,
): ReadonlyArray<PlannedStep> {
  const standalone = plan(target, index.registry, {
    docs: index.workspace.docs,
    referenced: new Set(),
  })
  return standalone.examples
    .filter(
      (ex) => !ex.headerBinding && (slug === '' || ex.scopeStack.some((h) => slugify(h) === slug)),
    )
    .flatMap((ex) => ex.steps)
}

function sectionHeadings(target: Doc, slug: string) {
  return target.headings.filter((h) => slugify(h.text) === slug)
}

// `[text](target)` → `target`, as written.
function linkTarget(written: string): string {
  return /\]\(\s*([^\s)]+)\s*\)$/.exec(written)?.[1] ?? written
}

// The sentences a rename's new expression would match that the rename does
// not rewrite (#120): explanation that, after the rename, runs as an example
// nobody wrote. The client asks before applying a rename that has any.
function capturedBy(
  store: Store,
  newExpression: string,
  sites: ReadonlyArray<{ readonly uri: string; readonly range: Range }>,
): ReadonlyArray<{ readonly uri: string; readonly range: Range; readonly text: string }> {
  const index = store.index()
  let only: ReturnType<typeof addStep>
  try {
    only = addStep(
      { ...index.registry, steps: [] },
      {
        expression: newExpression,
        expressionSourceFile: '',
        expressionSourceLine: 0,
        kind: 'stimulus',
        handler: () => {},
      },
    )
  } catch {
    return []
  }
  const captured: { uri: string; range: Range; text: string }[] = []
  for (const [path, oath] of index.oaths) {
    const uri = `file://${path}`
    for (const site of findSites(oath.doc, only)) {
      const range = toLspRange(spanRange(site.span))
      if (sites.some((s) => s.uri === uri && rangesOverlap(s.range, range))) continue
      const text = oath.doc.source.slice(site.span.startOffset, site.span.endOffset)
      captured.push({ uri, range, text })
    }
  }
  return captured
}

function rangesOverlap(a: Range, b: Range): boolean {
  const before = (x: Position, y: Position) =>
    x.line < y.line || (x.line === y.line && x.character < y.character)
  return before(a.start, b.end) && before(b.start, a.end)
}

function spanRange(span: Span): { start: Position; end: Position } {
  return {
    start: { line: span.startLine, character: span.startCol },
    end: { line: span.endLine, character: span.endCol },
  }
}

// Oath paths are '/'-separated in every environment the server runs in (the
// browser has no node:path), so these stay string-only.
function dirnamePosix(path: string): string {
  const i = path.lastIndexOf('/')
  return i === -1 ? '' : path.slice(0, i)
}

function basenamePosix(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function relativePosix(fromDir: string, to: string): string {
  const a = fromDir.split('/').filter(Boolean)
  const b = to.split('/').filter(Boolean)
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/')
}

function contains(range: { start: Position; end: Position }, position: Position): boolean {
  if (position.line < range.start.line || position.line > range.end.line) return false
  if (position.line === range.start.line && position.character < range.start.character) return false
  if (position.line === range.end.line && position.character > range.end.character) return false
  return true
}

// Returns the StepKind of matched steps strictly before and strictly after
// `position` (0-based LSP) in the given .md file.
function neighbourRolesForSelection(
  store: Store,
  uri: string,
  position: Position,
): { readonly before: ReadonlyArray<StepKind>; readonly after: ReadonlyArray<StepKind> } {
  const path = uriToPath(uri)
  // Convert 0-based LSP position to 1-based workspace-index position.
  const pos: Position = { line: position.line + 1, character: position.character + 1 }
  const fileMatches = store
    .index()
    .matches.filter((m) => m.oathPath === path)
    .slice()
    .sort((a, b) =>
      a.range.start.line !== b.range.start.line
        ? a.range.start.line - b.range.start.line
        : a.range.start.character - b.range.start.character,
    )
  const before: StepKind[] = []
  const after: StepKind[] = []
  for (const m of fileMatches) {
    if (posLt(m.range.end, pos)) {
      before.push(m.stepDef.kind)
    } else if (posLt(pos, m.range.start)) {
      after.push(m.stepDef.kind)
    }
    // A match that contains pos is neither (shouldn't happen for an unmatched selection).
  }
  return { before, after }
}

// Returns true if position `a` is strictly before position `b`.
function posLt(a: Position, b: Position): boolean {
  if (a.line !== b.line) return a.line < b.line
  return a.character < b.character
}

function resolveStepAt(store: Store, uri: string, position: Position): StepAtResult {
  const path = uriToPath(uri)
  const pos: Position = { line: position.line + 1, character: position.character + 1 }
  const index = store.index()
  let stepDef = index.stepDefs.find((d) => d.file === path && contains(d.expressionRange, pos))
  if (!stepDef) {
    const m = index.matches.find((m) => m.oathPath === path && contains(m.range, pos))
    if (m) stepDef = m.stepDef
  }
  if (!stepDef) return null

  const matches: StepAtMatch[] = index.matches
    .filter((m) => m.stepDef.expression === stepDef.expression && m.stepDef.file === stepDef.file)
    .map((m) => ({
      uri: `file://${m.oathPath}`,
      range: toLspRange(m.range),
      paramRanges: m.paramRanges.map(toLspRange),
      paramValues: m.paramValues,
      text: m.text,
    }))

  return {
    expression: stepDef.expression,
    stepDefUri: `file://${stepDef.file}`,
    expressionRange: toLspRange(stepDef.expressionRange),
    matches,
  }
}

type PreparedRename =
  | {
      readonly ok: true
      readonly stepAt: NonNullable<StepAtResult>
      readonly newExpression: string
      readonly diff: ReturnType<typeof diffExpressions>
    }
  | { readonly ok: false; readonly error: string }

// Shared front-half of renameStep/planRename: locate the step under the cursor,
// derive the new cucumber expression (from the edited sentence in a .md, or
// verbatim in a .steps.ts where custom param types like {airport} apply),
// reject a no-op rename, then diff old vs new.
function prepareRename(
  store: Store,
  uri: string,
  position: Position,
  newName: string,
): PreparedRename {
  const stepAt = resolveStepAt(store, uri, position)
  if (!stepAt) return { ok: false, error: 'No step under cursor.' }

  const isDoc = store.isDoc(uriToPath(uri))
  let newExpression: string
  if (isDoc) {
    try {
      // Only `.expression` is used here (the template shapes fullCode, which
      // this call discards) — the language doesn't matter for deriving the
      // cucumber expression from the edited sentence.
      const template = store.snippetTemplate('typescript')
      newExpression = generateSnippet(newName, store.index().registry, {
        ...(template !== undefined ? { template } : {}),
      }).expression
    } catch (e) {
      return {
        ok: false,
        error: `Cannot derive a cucumber expression from "${newName}": ${(e as Error).message}`,
      }
    }
  } else {
    newExpression = newName
  }

  if (newExpression === stepAt.expression) {
    return { ok: false, error: 'Nothing to rename — the expression is unchanged.' }
  }

  let diff: ReturnType<typeof diffExpressions>
  try {
    diff = diffExpressions(stepAt.expression, newExpression, store.index().registry)
  } catch (e) {
    return { ok: false, error: `Invalid cucumber expression: ${(e as Error).message}` }
  }
  return { ok: true, stepAt, newExpression, diff }
}

// Shrink an expression-literal range to exclude the surrounding quotes. The
// walker emits the literal's full extent including quotes; the inner range is
// (outer.start + 1) .. (outer.end - 1) — string literals don't span lines in
// our discovery, so this is a single-line trim.
function innerRange(outer: Range): Range {
  return {
    start: { line: outer.start.line, character: outer.start.character + 1 },
    end: { line: outer.end.line, character: outer.end.character - 1 },
  }
}

// Friendlier variable names for the built-in types — same map snippet.ts uses
// so a fresh snippet and a sync produce the same names.
const FRIENDLY_NAMES: Record<string, string> = {
  int: 'count',
  float: 'price',
  string: 'user',
  emph: 'text',
}

// Default placeholder values for the built-in parameter types. Strings get
// surrounding quotes so the user can tab through to a quoted value.
const BUILTIN_PLACEHOLDERS: Record<string, string> = {
  int: '0',
  float: '0.0',
  string: '"value"',
  emph: '*value*',
}

function buildSnippet(
  expression: string,
  registry: Parameters<typeof expressionSegments>[1],
): string {
  const segs = expressionSegments(expression, registry)
  let stop = 1
  let out = ''
  for (const s of segs) {
    if (s.kind === 'param') {
      const placeholder = BUILTIN_PLACEHOLDERS[s.name] ?? s.name
      out += `\${${stop}:${placeholder}}`
      stop++
    } else {
      out += s.text
    }
  }
  return out
}

function expressionLiteralText(
  expression: string,
  registry: Parameters<typeof expressionSegments>[1],
): string {
  return expressionSegments(expression, registry)
    .map((s) => (s.kind === 'param' ? '' : s.text))
    .join(' ')
    .trim()
}

function buildHandlerSync(input: {
  stepDefUri: string
  old: {
    range: { start: Position; end: Position }
    params: ReadonlyArray<{ name: string; typeText: string }>
  }
  paramFates: ReadonlyArray<
    | { kind: 'kept'; oldIndex: number; newIndex: number; nameUnchanged: boolean }
    | { kind: 'added'; newIndex: number; name: string }
    | { kind: 'removed'; oldIndex: number }
  >
  newExpressionParams: ReadonlyArray<string>
  registry: {
    parameterTypes: { parameterTypes: Iterable<{ name?: string | undefined; type: unknown }> }
  }
  snippetEmitter?: SnippetEmitter
}): HandlerSync | undefined {
  const { old, paramFates, newExpressionParams, registry } = input
  const emitter = input.snippetEmitter ?? createTypeScriptSnippetEmitter()
  // Index parameter types by name once so per-fate lookup is O(1).
  const paramTypeByName = new Map<string, { type: unknown }>()
  for (const pt of registry.parameterTypes.parameterTypes) {
    if (pt.name) paramTypeByName.set(pt.name, pt)
  }
  // Kotlin lambdas carry user params only (state is the receiver): the whole
  // old params list is user params, and there is no ctx prefix to render.
  const ctxParam = emitter.stateInParams ? old.params[0] : undefined
  const oldUserParams = emitter.stateInParams ? old.params.slice(1) : [...old.params]

  // Walk fates in newIndex order so we emit args in the order the new
  // expression expects them.
  const ordered = paramFates
    .filter(
      (f): f is Exclude<(typeof paramFates)[number], { kind: 'removed' }> => f.kind !== 'removed',
    )
    .sort((a, b) => a.newIndex - b.newIndex)

  const usedNames = new Map<string, number>()
  const newUserParams: { name: string; typeText: string }[] = []
  for (const fate of ordered) {
    const newPtName = newExpressionParams[fate.newIndex] ?? ''
    if (fate.kind === 'kept' && fate.nameUnchanged) {
      const reuse = oldUserParams[fate.oldIndex]
      if (reuse) {
        newUserParams.push(reuse)
        bumpUsed(usedNames, reuse.name)
        continue
      }
    }
    const baseName = freshName(newPtName, usedNames)
    const paramType = paramTypeByName.get(newPtName)
    const typeText = emitter.typeNameFor(paramType ?? { type: String })
    newUserParams.push({ name: baseName, typeText })
  }

  if (!emitter.stateInParams && newUserParams.length === 0) {
    // An empty Kotlin param list would strand the lambda's '->'; skip the
    // sync rather than corrupt the file (the author removes the params).
    return undefined
  }

  const userText = newUserParams.map((p) => emitter.renderParam(p.name, p.typeText)).join(', ')
  const ctxText = ctxParam
    ? emitter.renderParam(ctxParam.name, ctxParam.typeText)
    : emitter.stateInParams
      ? emitter.renderStateParam()
      : ''
  const newText = ctxText ? (userText ? `${ctxText}, ${userText}` : ctxText) : userText

  return {
    uri: input.stepDefUri,
    // Convert the StepDef's 1-based range to LSP's 0-based.
    range: {
      start: { line: old.range.start.line - 1, character: old.range.start.character - 1 },
      end: { line: old.range.end.line - 1, character: old.range.end.character - 1 },
    },
    newText,
  }
}

function freshName(ptName: string, used: Map<string, number>): string {
  const baseName = FRIENDLY_NAMES[ptName] ?? (ptName || 'arg')
  const next = (used.get(baseName) ?? 0) + 1
  used.set(baseName, next)
  return next === 1 ? baseName : `${baseName}${next}`
}

function bumpUsed(used: Map<string, number>, name: string): void {
  used.set(name, (used.get(name) ?? 0) + 1)
}

export function toLspRange(range: { start: Position; end: Position }): Range {
  return {
    start: { line: range.start.line - 1, character: range.start.character - 1 },
    end: { line: range.end.line - 1, character: range.end.character - 1 },
  }
}
