import { PassThrough } from 'node:stream'
import { hashSource, type OathResults } from '@varar/core'
import { DEFAULT_SNIPPET_TEMPLATE } from '@varar/language'
import { expect, test, vi } from 'vitest'
import {
  type CodeAction,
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
    copy: async (from, to) => {
      files[to] = files[from] as string
    },
    matches: (path, globs) => ends(path, globs.include),
  }
}

// A language server and a client, joined by two in-memory streams.
async function start(
  files: Record<string, string>,
  moreDiagnostics?: (uri: string) => ReadonlyArray<Diagnostic>,
  rootUri: string | null = null,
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
  await client.sendRequest('initialize', {
    processId: null,
    rootUri,
    capabilities: {},
    ...(rootUri ? { workspaceFolders: [{ uri: rootUri, name: 'w' }] } : {}),
  })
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

// ADR 0024: a mismatched cell of the last run can be accepted where it is.
test('a mismatched cell offers its replacement, and an image its copy', async () => {
  const oath = 'The fee is £2.50.\n\n![chart](images/chart.svg)\n'
  const at = (text: string) => ({ from: oath.indexOf(text), to: oath.indexOf(text) + text.length })
  const results: OathResults = {
    version: 3,
    oathPath: 'fees.md',
    sourceHash: hashSource(oath),
    examples: [
      {
        name: 'fee',
        status: 'failed',
        lines: [1],
        failure: {
          line: 1,
          message: 'm',
          stack: 's',
          cells: [{ ...at('£2.50'), actual: '£3.00', replacement: '£3.00' }],
        },
      },
      {
        name: 'chart',
        status: 'failed',
        lines: [3],
        failure: {
          line: 3,
          message: 'm',
          stack: 's',
          cells: [
            {
              ...at('images/chart.svg'),
              actual: '.varar/artifacts/fees.md/3-actual.svg',
              mediaType: 'image/svg+xml',
            },
          ],
        },
      },
    ],
  }
  const files: Record<string, string> = {
    '/w/fees.md': oath,
    '/w/.varar/fees.md.json': JSON.stringify(results),
    '/w/.varar/artifacts/fees.md/3-actual.svg': '<svg new/>',
  }
  const { client } = await start(files, undefined, 'file:///w')
  const uri = 'file:///w/fees.md'
  client.sendNotification('textDocument/didOpen', {
    textDocument: { uri, languageId: 'markdown', version: 1, text: oath },
  })
  const actionsAt = (line: number, character: number): Promise<CodeAction[]> =>
    client.sendRequest('textDocument/codeAction', {
      textDocument: { uri },
      range: { start: { line, character }, end: { line, character } },
      context: { diagnostics: [] },
    })

  const [replace] = await actionsAt(0, 12)
  expect(replace).toMatchObject({
    title: 'Replace with actual: £3.00',
    edit: {
      changes: {
        [uri]: [
          {
            range: { start: { line: 0, character: 11 }, end: { line: 0, character: 16 } },
            newText: '£3.00',
          },
        ],
      },
    },
  })

  const [copy] = await actionsAt(2, 12)
  expect(copy?.title).toBe('Accept the image the run produced (images/chart.svg)')
  await client.sendRequest('workspace/executeCommand', copy?.command)
  expect(files['/w/images/chart.svg']).toBe('<svg new/>')

  // Nothing is offered once the buffer is no longer what the run saw.
  client.sendNotification('textDocument/didChange', {
    textDocument: { uri, version: 2 },
    contentChanges: [{ text: oath.replace('fee', 'charge') }],
  })
  expect(await actionsAt(0, 15)).toEqual([])
})
