import { loadConfig } from '@varar/config'
import type { StepKind } from '@varar/core'
import { TextDocument } from 'vscode-languageserver-textdocument'
import { buildHandlers } from './handlers.ts'
import { createNodeFileSystem } from './node-file-system.ts'
import { createNodeGrammarLoader } from './node-grammar-loader.ts'
import { type OathProse, proseReport } from './prose.ts'
import type { Range } from './protocol.ts'
import { type AddToGroupResult, type AddToLockResult, createStore } from './store.ts'
import { uriToPath } from './uri.ts'

// The language server's engine without the protocol: what the MCP server
// (`varar-mcp`) drives for a coding agent. Same store, same handlers, so a
// rename here and an F2 in an editor cannot disagree.

export type StepSummary = {
  readonly expression: string
  readonly kind: StepKind
  readonly file: string
  // 1-based, where the expression is written.
  readonly line: number
  // How many sentences across all oaths this step matches.
  readonly uses: number
}

export type StepDraft = {
  // The step definition, ready to paste into a step file.
  readonly code: string
  // The expression it declares, with the sentence's values as parameters.
  readonly expression: string
  // The language it is written in, chosen from the configured step globs.
  readonly language: string
  // The role it is written with: the one asked for, else the guess.
  readonly role: StepKind
}

export type FileEdit = {
  readonly path: string
  // 0-based LSP coordinates, end exclusive.
  readonly range: Range
  // What the range holds today, so a dry run can show before and after.
  readonly oldText: string
  readonly newText: string
}

export type RenamePlan =
  | { readonly ok: true; readonly edits: ReadonlyArray<FileEdit> }
  | { readonly ok: false; readonly error: string }

export type WorkspaceDiagnostic = {
  readonly path: string
  // 1-based.
  readonly line: number
  readonly col: number
  readonly severity: 'error' | 'warning'
  readonly code: string
  readonly message: string
}

export type { OathProse, ProseParagraph, SectionProse } from './prose.ts'
export type { AddToGroupResult, AddToLockResult } from './store.ts'

export type VararWorkspace = {
  // Re-read the workspace from disk. A long-lived caller (the MCP server)
  // calls it before each request, since files change between requests.
  refresh(): Promise<void>
  steps(): ReadonlyArray<StepSummary>
  // What the editor would underline across every oath: drift, ambiguous
  // matches, broken references, near misses. Read from the step files
  // statically, so it works in every language, without running anything.
  diagnostics(): ReadonlyArray<WorkspaceDiagnostic>
  // A step definition drafted from a sentence, in the project's step language
  // and with its snippet template: the same text the editor's "define step"
  // action inserts. Writes nothing. With `path` (absolute) and `line`
  // (1-based), the role is guessed from where the sentence sits in its
  // example: the last sentence is a sensor, any other a stimulus. `role`
  // overrides the guess.
  draftStep(text: string, path?: string, line?: number, role?: StepKind): StepDraft
  // What each oath runs and what it only says, section by section, keyed by
  // absolute path: the paragraphs that match no step, and how many examples
  // sit beside them.
  prose(): ReadonlyMap<string, OathProse>
  // Accept drift for one oath: its paragraphs that stopped being examples
  // are recorded as prose in varar.lock.
  acceptDrift(path: string): Promise<void>
  // Rename the step whose expression is `from` to `to`, rewriting every
  // sentence it matches. Plans only — `apply` writes.
  rename(from: string, to: string): Promise<RenamePlan>
  // Write edits to disk and return the paths that changed.
  apply(edits: ReadonlyArray<FileEdit>): Promise<ReadonlyArray<string>>
  // Add the example at `line` (1-based) of an oath, or with no line the whole
  // oath, to a group's selection file (ADR 0020). `path` is absolute.
  addToGroup(group: string, path: string, line?: number): Promise<AddToGroupResult>
  // Record the paragraph at `line` (1-based) of an oath in varar.lock before
  // any step matches it, so drift reports it until one does. `path` is absolute.
  addToLock(path: string, line: number): Promise<AddToLockResult>
}

export async function openWorkspace(root: string): Promise<VararWorkspace> {
  const fs = createNodeFileSystem(root)
  const store = createStore({
    fs,
    config: await loadConfig(root),
    grammarLoader: createNodeGrammarLoader(),
    root,
  })
  await store.reindex()
  const handlers = buildHandlers(store)

  return {
    refresh: () => store.reindex(),
    diagnostics() {
      return store.index().diagnostics.map((d) => ({
        path: d.oathPath,
        line: d.range.start.line,
        col: d.range.start.character,
        severity: d.severity,
        code: d.code,
        message: d.message,
      }))
    },
    draftStep(text, path, line, role) {
      const located =
        path !== undefined && line !== undefined
          ? { uri: `file://${path}`, position: { line: line - 1, character: 0 } }
          : {}
      const drafted = handlers.generateSnippet({
        text,
        ...located,
        ...(role !== undefined ? { role } : {}),
      })
      return {
        code: drafted.fullCode,
        expression: drafted.expression,
        language: drafted.language,
        role: drafted.role,
      }
    },
    prose() {
      const out = new Map<string, OathProse>()
      for (const [path, { doc, plan }] of store.index().oaths) out.set(path, proseReport(doc, plan))
      return out
    },
    addToGroup: (group, path, line) => store.addToGroup(group, path, line),
    async addToLock(path, line) {
      const result = await store.addToLock(path, line)
      // The new lock line is drift until a step matches the paragraph.
      if (result.ok && result.changed) await store.reindex()
      return result
    },
    async acceptDrift(path) {
      await store.acceptDrift(path)
      await store.reindex()
    },
    steps() {
      const { stepDefs, matches } = store.index()
      return stepDefs.map((d) => ({
        expression: d.expression,
        kind: d.kind,
        file: d.file,
        line: d.expressionRange.start.line,
        uses: matches.filter(
          (m) => m.stepDef.file === d.file && m.stepDef.expression === d.expression,
        ).length,
      }))
    },
    async rename(from, to) {
      const defs = store.index().stepDefs.filter((d) => d.expression === from)
      const [def] = defs
      if (def === undefined) {
        return { ok: false, error: `No step definition has the expression "${from}".` }
      }
      if (defs.length > 1) {
        const where = defs.map((d) => `${d.file}:${d.expressionRange.start.line}`).join(', ')
        return {
          ok: false,
          error: `${defs.length} step definitions have the expression "${from}": ${where}. Rename one in an editor.`,
        }
      }
      const result = handlers.rename({
        uri: `file://${def.file}`,
        // The index is 1-based; handlers take 0-based LSP positions.
        position: {
          line: def.expressionRange.start.line - 1,
          character: def.expressionRange.start.character - 1,
        },
        newName: to,
      })
      if (!result.ok) return result
      const edits: FileEdit[] = []
      for (const e of result.edits) {
        const path = uriToPath(e.uri)
        const doc = TextDocument.create(e.uri, '', 0, await fs.read(path))
        const oldText = doc.getText(e.range)
        // A handler signature the rename leaves as it was is not an edit.
        if (oldText !== e.newText) edits.push({ path, range: e.range, oldText, newText: e.newText })
      }
      return { ok: true, edits }
    },
    async apply(edits) {
      const byPath = new Map<string, FileEdit[]>()
      for (const e of edits) byPath.set(e.path, [...(byPath.get(e.path) ?? []), e])
      for (const [path, fileEdits] of byPath) {
        const doc = TextDocument.create(`file://${path}`, '', 0, await fs.read(path))
        await fs.write(path, TextDocument.applyEdits(doc, fileEdits))
      }
      return [...byPath.keys()]
    },
  }
}
