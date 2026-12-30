import { type Diagnostic, linter } from '@codemirror/lint'
import { LSPPlugin } from '@codemirror/lsp-client'
import { type Extension, StateEffect, StateField } from '@codemirror/state'

// What the language server says about a file, kept in the editor's state and
// shown through a lint source of its own.
//
// The lsp-client's own handler hands them to `setDiagnostics`, which holds
// one list for the whole editor. A `linter()` source replaces that list each
// time it runs, and the oath has two (run results, drift), so the server's
// diagnostics were gone as soon as the first run came back. A lint source per
// origin lets CodeMirror show them all.

const setServerDiagnostics = StateEffect.define<ReadonlyArray<Diagnostic>>()

const serverDiagnosticsField = StateField.define<ReadonlyArray<Diagnostic>>({
  create: () => [],
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setServerDiagnostics)) return e.value
    if (!tr.docChanged) return value
    // Until the server answers the edit, keep each one on the text it was on.
    const length = tr.startState.doc.length
    return value.flatMap((d) => {
      if (d.to > length) return []
      const from = tr.changes.mapPos(d.from, 1)
      return [{ ...d, from, to: Math.max(from, tr.changes.mapPos(d.to, -1)) }]
    })
  },
})

const serverLinter = linter((view) => view.state.field(serverDiagnosticsField), {
  needsRefresh: (u) =>
    u.transactions.some((t) => t.effects.some((e) => e.is(setServerDiagnostics))),
})

// For every editor the language server knows about.
export function serverDiagnostics(): Extension {
  return [serverDiagnosticsField, serverLinter]
}

type Position = { readonly line: number; readonly character: number }
type Published = {
  readonly uri: string
  readonly version?: number | null
  readonly diagnostics: ReadonlyArray<{
    readonly range: { readonly start: Position; readonly end: Position }
    readonly severity?: number
    readonly message: string
  }>
}
// The part of the lsp-client's LSPClient this needs.
type Client = {
  readonly workspace: {
    getFile(uri: string): { readonly version: number; getView(): unknown } | null | undefined
  }
}

const SEVERITY = ['error', 'error', 'warning', 'info', 'hint'] as const

// The LSPClient's handler for `textDocument/publishDiagnostics`. True when
// the diagnostics were taken, so the client's own handler leaves them alone.
export function takeServerDiagnostics(client: Client, params: Published): boolean {
  const file = client.workspace.getFile(params.uri)
  if (!file || (params.version != null && params.version !== file.version)) return false
  const view = file.getView() as Parameters<typeof LSPPlugin.get>[0] | null
  const plugin = view && LSPPlugin.get(view)
  if (!view || !plugin || view.state.field(serverDiagnosticsField, false) === undefined) {
    return false
  }
  // A diagnostic that does not fit is of a text the reader has since changed
  // (TypeScript's come a moment late, with no version): the next ones are on
  // their way, so it is dropped.
  const lines = plugin.syncedDoc.lines
  const length = view.state.doc.length
  const place = (p: Position): number | undefined => {
    if (p.line >= lines) return undefined
    const offset = plugin.fromPosition(p, plugin.syncedDoc)
    if (offset > plugin.syncedDoc.length) return undefined
    const at = plugin.unsyncedChanges.mapPos(offset)
    return at <= length ? at : undefined
  }
  view.dispatch({
    effects: setServerDiagnostics.of(
      params.diagnostics.flatMap((d) => {
        const from = place(d.range.start)
        const to = place(d.range.end)
        if (from === undefined || to === undefined) return []
        const severity = SEVERITY[d.severity ?? 1] ?? 'error'
        return [{ from, to: Math.max(from, to), severity, message: d.message }]
      }),
    ),
  })
  return true
}
