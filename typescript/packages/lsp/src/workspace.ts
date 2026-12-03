import { loadConfig } from '@varar/config'
import type { StepKind } from '@varar/core'
import { TextDocument } from 'vscode-languageserver-textdocument'
import { buildHandlers } from './handlers.ts'
import { createNodeFileSystem } from './node-file-system.ts'
import { createNodeGrammarLoader } from './node-grammar-loader.ts'
import type { Range } from './protocol.ts'
import { createStore } from './store.ts'
import { uriToPath } from './uri.ts'

// The language server's engine without the protocol: what `varar rename` and
// `varar mcp` drive from a shell or an agent. Same store, same handlers, so a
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

export type VararWorkspace = {
  steps(): ReadonlyArray<StepSummary>
  // Rename the step whose expression is `from` to `to`, rewriting every
  // sentence it matches. Plans only — `apply` writes.
  rename(from: string, to: string): Promise<RenamePlan>
  // Write edits to disk and return the paths that changed.
  apply(edits: ReadonlyArray<FileEdit>): Promise<ReadonlyArray<string>>
}

export async function openWorkspace(root: string): Promise<VararWorkspace> {
  const fs = createNodeFileSystem(root)
  const store = createStore({
    fs,
    config: await loadConfig(root),
    grammarLoader: createNodeGrammarLoader(),
  })
  await store.reindex()
  const handlers = buildHandlers(store)

  return {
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
