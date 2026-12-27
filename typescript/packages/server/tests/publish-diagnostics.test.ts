import { PassThrough } from 'node:stream'
import { DEFAULT_SNIPPET_TEMPLATE } from '@varar/language'
import { expect, test, vi } from 'vitest'
import {
  createConnection,
  createProtocolConnection,
  type Diagnostic,
  type PublishDiagnosticsParams,
  StreamMessageReader,
  StreamMessageWriter,
} from 'vscode-languageserver/node'
import type { FileSystem } from '../src/file-system.ts'
import { createNodeGrammarLoader } from '../src/node-grammar-loader.ts'
import { registerHandlers } from '../src/server.ts'

const STEPS = 'file:///s.steps.ts'

function memoryFs(files: Record<string, string>): FileSystem {
  const ends = (path: string, globs: ReadonlyArray<string>) =>
    globs.some((g) => path.endsWith(g.slice(g.lastIndexOf('.'))))
  return {
    list: async (globs) => Object.keys(files).filter((p) => ends(p, globs.include)),
    read: async (path) => {
      const text = files[path]
      if (text === undefined) throw new Error(`no such file: ${path}`)
      return text
    },
    write: async (path, content) => {
      files[path] = content
    },
    matches: (path, globs) => ends(path, globs.include),
  }
}

// A language server and a client, joined by two in-memory streams.
async function start(
  files: Record<string, string>,
  moreDiagnostics?: (uri: string) => ReadonlyArray<Diagnostic>,
) {
  const up = new PassThrough()
  const down = new PassThrough()
  const connection = createConnection(new StreamMessageReader(up), new StreamMessageWriter(down))
  const server = registerHandlers(
    connection,
    async () => ({
      fs: memoryFs(files),
      config: {
        docs: { include: ['**/*.md'], exclude: [] },
        steps: ['**/*.steps.ts'],
        snippets: { typescript: DEFAULT_SNIPPET_TEMPLATE },
        groups: {},
        diagnostics: {},
      },
      grammarLoader: createNodeGrammarLoader(),
    }),
    moreDiagnostics ? { moreDiagnostics } : {},
  )
  connection.listen()

  const client = createProtocolConnection(
    new StreamMessageReader(down),
    new StreamMessageWriter(up),
  )
  // The latest set each URI was sent: a publish replaces the one before.
  const latest = new Map<string, ReadonlyArray<string>>()
  client.onNotification('textDocument/publishDiagnostics', (p: PublishDiagnosticsParams) => {
    latest.set(
      p.uri,
      p.diagnostics.map((d) => String(d.code)),
    )
  })
  client.listen()
  await client.sendRequest('initialize', { processId: null, rootUri: null, capabilities: {} })
  return { server, client, latest }
}

const typeError: Diagnostic = {
  code: 'ts2345',
  message: 'Argument of type string is not assignable to number.',
  range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
}

test('a step no sentence matches is published for its step file', async () => {
  const { latest } = await start({
    '/s.steps.ts': `stimulus('I open the vault', () => {})\nsensor('the vault is empty', () => {})\n`,
    '/vault.md': 'I open the vault.\n',
  })
  await vi.waitFor(() => expect(latest.get(STEPS)).toEqual(['orphan-step']))
})

// Where the host type-checks step files itself (the website's worker), the
// server is the one publisher: were the host to publish too, each would
// replace what the other sent for that file.
test("the host's diagnostics for a file are published with the server's own", async () => {
  const mine = new Map<string, ReadonlyArray<Diagnostic>>()
  const files = {
    '/s.steps.ts': `stimulus('I open the vault', () => {})\nsensor('the vault is empty', () => {})\n`,
    '/vault.md': 'I open the vault.\n',
  }
  const { server, client, latest } = await start(files, (uri) => mine.get(uri) ?? [])

  mine.set(STEPS, [typeError])
  server.republish(STEPS)
  await vi.waitFor(() => expect(latest.get(STEPS)).toEqual(['orphan-step', 'ts2345']))

  // The oath changes and the step is used. The orphan warning goes; the
  // host's diagnostic, which nothing recomputed, stays.
  client.sendNotification('textDocument/didOpen', {
    textDocument: {
      uri: 'file:///vault.md',
      languageId: 'markdown',
      version: 1,
      text: 'I open the vault.\n\nThen the vault is empty.\n',
    },
  })
  await vi.waitFor(() => expect(latest.get(STEPS)).toEqual(['ts2345']))

  mine.set(STEPS, [])
  server.republish(STEPS)
  await vi.waitFor(() => expect(latest.get(STEPS)).toEqual([]))
})
