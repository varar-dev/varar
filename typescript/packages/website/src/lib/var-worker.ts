import { DEFAULT_SNIPPET_TEMPLATE } from '@varar/language'
import { registerHandlers } from '@varar/server'
import {
  BrowserMessageReader,
  BrowserMessageWriter,
  createConnection,
  type Diagnostic,
} from 'vscode-languageserver/browser'
import { createBrowserGrammarLoader } from './browser-grammar-loader.ts'
import { createMemoryFileSystem } from './memory-file-system.ts'
import { createTsDiagnostics } from './ts-diagnostics.ts'

const config = {
  docs: { include: ['**/*.md'], exclude: [] },
  steps: ['**/*.steps.ts'],
  snippets: { typescript: DEFAULT_SNIPPET_TEMPLATE },
  groups: {},
  diagnostics: {},
}

// One-time handshake on the worker's default channel: the main thread sends
// { seed } plus a dedicated MessagePort (arrives as event.ports[0], not on
// event.data — the standard way a transferred port shows up) for all
// subsequent LSP traffic. BrowserMessageReader's constructor claims
// `port.onmessage` outright (a direct assignment, not addEventListener), so
// it can't share the worker's default channel with this handshake — every
// mounted <Editor>'s <File> children are collected into `seed` by
// editor-mount.ts before this worker is even created.
self.onmessage = (e: MessageEvent<{ seed: Record<string, string> }>) => {
  self.onmessage = null // done with the default channel
  const port = e.ports[0]
  if (!port) return

  const reader = new BrowserMessageReader(port as unknown as DedicatedWorkerGlobalScope)
  const writer = new BrowserMessageWriter(port as unknown as DedicatedWorkerGlobalScope)
  const connection = createConnection(reader, writer)

  const tsd = createTsDiagnostics()
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  // TypeScript's diagnostics for each .ts tab, as last computed. The Varar
  // server publishes them with its own (an `orphan-step` lands in a step tab
  // too): were this worker to publish them itself, each publish would replace
  // the other's.
  const typeErrors = new Map<string, ReadonlyArray<Diagnostic>>()

  function onDidChangeDocument(uri: string, text: string): void {
    // Every .ts doc feeds the TS service — plain .ts library tabs both get
    // their own diagnostics and make `./yahtzee`-style imports in .steps.ts
    // tabs resolve.
    if (!uri.endsWith('.ts')) return
    tsd.updateDoc(uri, text)
    clearTimeout(timers.get(uri))
    timers.set(
      uri,
      setTimeout(() => {
        typeErrors.set(uri, tsd.diagnostics(uri))
        server.republish(uri)
      }, 250),
    )
  }

  const server = registerHandlers(
    connection,
    async () => ({
      fs: createMemoryFileSystem(e.data.seed),
      config,
      grammarLoader: createBrowserGrammarLoader(),
    }),
    { onDidChangeDocument, moreDiagnostics: (uri) => typeErrors.get(uri) ?? [] },
  )
  connection.listen()
}
