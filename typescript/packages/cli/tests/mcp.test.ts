import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { openWorkspace } from '@varar/lsp/workspace'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { createMcpServer } from '../src/mcp.ts'

let dir: string

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'varar-mcp-')))
  writeFileSync(
    join(dir, 'varar.config.json'),
    '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
  )
  writeFileSync(
    join(dir, 'a.steps.ts'),
    `stimulus('I greet {string}', () => {})\nsensor('the greeting is {string}', () => '')\n`,
  )
  writeFileSync(join(dir, 'a.md'), '# A\n\nGiven I greet "world"\n')
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

async function server() {
  return createMcpServer(await openWorkspace(dir), dir)
}

async function callTool(name: string, args: Record<string, unknown> = {}) {
  const response = await (await server()).handle({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, arguments: args },
  })
  return response?.result as { structuredContent?: unknown; isError?: boolean; content: unknown }
}

test('initialize agrees on a protocol version and offers tools', async () => {
  const response = await (await server()).handle({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't' } },
  })
  expect(response?.result).toMatchObject({
    protocolVersion: '2025-06-18',
    capabilities: { tools: {} },
    serverInfo: { name: 'varar' },
  })
})

test('a notification gets no response', async () => {
  const s = await server()
  expect(await s.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeUndefined()
})

test('tools/list names the five tools', async () => {
  const response = await (await server()).handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  const tools = (response?.result as { tools: { name: string }[] } | undefined)?.tools.map(
    (t) => t.name,
  )
  expect(tools).toEqual(['list_steps', 'diagnostics', 'plan_rename', 'rename_step', 'accept_drift'])
})

test('list_steps reports each step, its role and how many sentences use it', async () => {
  expect((await callTool('list_steps')).structuredContent).toEqual({
    steps: [
      { expression: 'I greet {string}', kind: 'stimulus', file: 'a.steps.ts', line: 1, uses: 1 },
      {
        expression: 'the greeting is {string}',
        kind: 'sensor',
        file: 'a.steps.ts',
        line: 2,
        uses: 0,
      },
    ],
  })
})

test('diagnostics reports a near miss, and sees files changed since the server started', async () => {
  const s = await server()
  writeFileSync(join(dir, 'a.md'), '# A\n\nGiven I greet "world".\n\nThe greeting is "hello".\n')
  const response = await s.handle({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'diagnostics', arguments: { path: 'a.md' } },
  })
  const diagnostics = (
    response?.result as { structuredContent: { diagnostics: unknown[] } } | undefined
  )?.structuredContent.diagnostics
  expect(diagnostics).toEqual([
    expect.objectContaining({
      path: 'a.md',
      line: 5,
      col: 1,
      code: 'near-miss',
      severity: 'warning',
    }),
  ])
})

test('plan_rename previews, rename_step writes', async () => {
  const args = { from: 'I greet {string}', to: 'I welcome {string}' }
  const plan = (await callTool('plan_rename', args)).structuredContent
  expect(plan).toEqual({
    edits: [
      {
        path: 'a.steps.ts',
        line: 1,
        col: 11,
        oldText: 'I greet {string}',
        newText: 'I welcome {string}',
      },
      { path: 'a.md', line: 3, col: 7, oldText: 'I greet "world"', newText: 'I welcome "world"' },
    ],
    written: [],
  })
  expect(readFileSync(join(dir, 'a.md'), 'utf8')).toBe('# A\n\nGiven I greet "world"\n')

  expect((await callTool('rename_step', args)).structuredContent).toMatchObject({
    written: ['a.steps.ts', 'a.md'],
  })
  expect(readFileSync(join(dir, 'a.md'), 'utf8')).toBe('# A\n\nGiven I welcome "world"\n')
})

test('a refused rename is a tool result with isError, not a protocol error', async () => {
  const result = await callTool('rename_step', { from: 'I wave', to: 'I welcome {string}' })
  expect(result).toEqual({
    content: [{ type: 'text', text: 'No step definition has the expression "I wave".' }],
    isError: true,
  })
})

// A plugin-installed server starts in every project. Where Varar isn't set
// up, an empty step list would read as "no steps yet".
test('in a project without varar.config.json, every tool says Varar is not set up', async () => {
  rmSync(join(dir, 'varar.config.json'))
  const result = await callTool('list_steps')
  expect(result.isError).toBe(true)
  expect(JSON.stringify(result.content)).toContain(
    "has no varar.config.json, so Varar isn't set up here",
  )
})

// Started from elsewhere, the way an agent host may: the project comes from
// CLAUDE_PROJECT_DIR, or from --root.
test.each([
  ['CLAUDE_PROJECT_DIR', [] as string[], (d: string) => ({ CLAUDE_PROJECT_DIR: d })],
  ['--root', ['--root'], () => ({})],
])(
  'varar mcp speaks newline-delimited JSON-RPC over stdio (project from %s)',
  async (_, flag, env) => {
    const bin = resolve(import.meta.dirname, '../src/bin.ts')
    const args = [bin, 'mcp', ...flag, ...(flag.length > 0 ? [dir] : [])]
    const child = spawn(process.execPath, args, {
      cwd: tmpdir(),
      env: { ...process.env, CLAUDE_PROJECT_DIR: undefined, ...env(dir) },
    })
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    try {
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2099-01-01' } })}\n`,
      )
      const init = JSON.parse((await lines.next()).value as string)
      expect(init).toMatchObject({ id: 1, result: { protocolVersion: '2025-11-25' } })

      child.stdin.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_steps' } })}\n`,
      )
      const listed = JSON.parse((await lines.next()).value as string)
      expect(listed.result.structuredContent.steps).toHaveLength(2)
    } finally {
      child.kill()
    }
  },
)

test('diagnostics reports drift, and accept_drift records it as prose', async () => {
  // Record today's examples as the baseline, then let one stop matching.
  writeFileSync(join(dir, 'varar.lock'), '# varar.lock v3\n')
  await callTool('accept_drift', { path: 'a.md' })
  writeFileSync(join(dir, 'a.md'), '# A\n\nGiven I wave at "world"\n')
  const codes = async () =>
    (
      (await callTool('diagnostics')).structuredContent as { diagnostics: { code: string }[] }
    ).diagnostics.map((d) => d.code)

  expect(await codes()).toContain('drift')
  await callTool('accept_drift', { path: 'a.md' })
  expect(await codes()).not.toContain('drift')
})
