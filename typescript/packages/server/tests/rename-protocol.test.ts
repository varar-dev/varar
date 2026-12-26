import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'

// Generic LSP clients (Neovim, Zed, coding agents) only speak the standard
// protocol, so this drives the real server binary over stdio with nothing but
// JSON-RPC: the advertised capability, prepareRename and rename.

type Message = { id?: number; result?: unknown; error?: { message: string } }

class Client {
  private buffer = Buffer.alloc(0)
  private nextId = 1
  private readonly pending = new Map<number, (m: Message) => void>()
  private readonly server: ChildProcessWithoutNullStreams

  constructor(server: ChildProcessWithoutNullStreams) {
    this.server = server
    server.stdout.on('data', (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk])
      for (;;) {
        const headerEnd = this.buffer.indexOf('\r\n\r\n')
        if (headerEnd === -1) return
        const length = Number(
          /Content-Length: (\d+)/.exec(this.buffer.subarray(0, headerEnd).toString())?.[1],
        )
        const start = headerEnd + 4
        if (this.buffer.length < start + length) return
        const message = JSON.parse(
          this.buffer.subarray(start, start + length).toString(),
        ) as Message
        this.buffer = this.buffer.subarray(start + length)
        if (message.id !== undefined) this.pending.get(message.id)?.(message)
      }
    })
  }

  private send(payload: object): void {
    const body = JSON.stringify({ jsonrpc: '2.0', ...payload })
    this.server.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
  }

  request(method: string, params: object): Promise<Message> {
    const id = this.nextId++
    const reply = new Promise<Message>((resolve) => this.pending.set(id, resolve))
    this.send({ id, method, params })
    return reply
  }

  notify(method: string, params: object): void {
    this.send({ method, params })
  }
}

let dir: string
let server: ChildProcessWithoutNullStreams
let client: Client
let capabilities: { renameProvider?: unknown }

beforeAll(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'varar-lsp-protocol-')))
  writeFileSync(
    join(dir, 'varar.config.json'),
    '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
  )
  writeFileSync(join(dir, 'a.steps.ts'), `stimulus('I greet {string}', () => {})\n`)
  writeFileSync(join(dir, 'a.md'), '# A\n\nGiven I greet "world"\n')
  server = spawn(process.execPath, [join(import.meta.dirname, '../src/bin.ts'), '--stdio'], {
    cwd: dir,
  })
  client = new Client(server)
  const init = await client.request('initialize', {
    processId: process.pid,
    rootUri: `file://${dir}`,
    capabilities: {},
  })
  capabilities = (init.result as { capabilities: typeof capabilities }).capabilities
  client.notify('initialized', {})
}, 30_000)

afterAll(() => {
  server?.kill()
  rmSync(dir, { recursive: true, force: true })
})

test('the server advertises rename with a prepare step', () => {
  expect(capabilities.renameProvider).toEqual({ prepareProvider: true })
})

test('prepareRename and rename work over plain JSON-RPC', async () => {
  const steps = `file://${join(dir, 'a.steps.ts')}`
  const position = { line: 0, character: 12 }
  const prepared = await client.request('textDocument/prepareRename', {
    textDocument: { uri: steps },
    position,
  })
  expect(prepared.result).toEqual({
    range: { start: { line: 0, character: 10 }, end: { line: 0, character: 26 } },
    placeholder: 'I greet {string}',
  })

  const renamed = await client.request('textDocument/rename', {
    textDocument: { uri: steps },
    position,
    newName: 'I welcome {string}',
  })
  expect(renamed.result).toEqual({
    changes: {
      [steps]: [
        {
          range: { start: { line: 0, character: 10 }, end: { line: 0, character: 26 } },
          newText: 'I welcome {string}',
        },
      ],
      [`file://${join(dir, 'a.md')}`]: [
        {
          range: { start: { line: 2, character: 6 }, end: { line: 2, character: 21 } },
          newText: 'I welcome "world"',
        },
      ],
    },
  })
})

test('a rename the server refuses comes back as an error with the reason', async () => {
  const renamed = await client.request('textDocument/rename', {
    textDocument: { uri: `file://${join(dir, 'a.steps.ts')}` },
    position: { line: 0, character: 12 },
    newName: 'I greet {string} {int} times',
  })
  expect(renamed.error?.message).toContain('adds {int}')
})
