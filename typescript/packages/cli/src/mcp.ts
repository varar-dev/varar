import { existsSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { type FileEdit, openWorkspace, type VararWorkspace } from '@varar/lsp/workspace'
import { VERSION } from './index.ts'

// `varar mcp`: a Model Context Protocol server over stdio, for coding agents.
// It exposes the language server's engine as tools: the steps there are,
// what is wrong across the oaths, and renaming a step so every sentence
// follows.
//
// Hand-rolled rather than built on the MCP SDK: five tools need initialize,
// tools/list and tools/call, and the SDK would bring its own dependency tree
// to every `npx @varar/cli`. Messages are newline-delimited JSON-RPC 2.0.

type Request = {
  readonly jsonrpc: '2.0'
  readonly id?: number | string
  readonly method: string
  readonly params?: Record<string, unknown>
}

type Response = {
  readonly jsonrpc: '2.0'
  readonly id: number | string
  readonly result?: unknown
  readonly error?: { readonly code: number; readonly message: string }
}

const PROTOCOL_VERSIONS = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']
const LATEST = PROTOCOL_VERSIONS[PROTOCOL_VERSIONS.length - 1]

const INSTRUCTIONS =
  'Varar runs Markdown oaths: a sentence that matches a step expression runs as a test, the rest is prose. ' +
  'Before adding a step, call list_steps and reuse one. Never hand-edit a step expression: rename_step ' +
  'rewrites the definition and every sentence it matches, where a missed sentence would silently become prose. ' +
  'After editing oaths or steps, call diagnostics.'

const RENAME_INPUT = {
  type: 'object',
  properties: {
    from: {
      type: 'string',
      description: 'The expression exactly as the step definition writes it.',
    },
    to: { type: 'string', description: 'The new expression.' },
  },
  required: ['from', 'to'],
} as const

const TOOLS = [
  {
    name: 'list_steps',
    description:
      'Every step definition: its expression, whether it is a stimulus (changes state) or a sensor (observes it), where it is defined, and how many sentences use it. Check this before writing a new step, to reuse one rather than add a near-duplicate.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'diagnostics',
    description:
      'Problems across all oaths, without running the tests: drift (a paragraph that used to be an example and is now prose), ambiguous matches, broken references, and near misses (a sentence that would match a step but for its capital first letter).',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Only this oath (relative path). Default: all.' },
      },
    },
  },
  {
    name: 'plan_rename',
    description:
      'Preview renaming a step expression: the edit to the step definition and to every sentence it matches. Writes nothing. Refuses a rename that adds or retypes a parameter, or that would turn explanation into an example.',
    inputSchema: RENAME_INPUT,
  },
  {
    name: 'rename_step',
    description:
      'Rename a step expression and rewrite every sentence it matches so each still matches. Writes the files. Refuses, changing nothing, a rename that adds or retypes a parameter, or that would turn explanation into an example.',
    inputSchema: RENAME_INPUT,
  },
  {
    name: 'accept_drift',
    description:
      "Record that an oath's paragraphs which stopped being examples are now prose on purpose (e.g. setup moved into a referenced section). Only for deliberate drift: when a step was renamed or a sentence capitalised by accident, fix the sentence instead.",
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'The oath, relative path.' } },
      required: ['path'],
    },
  },
] as const

export type McpServer = {
  handle(message: Request): Promise<Response | undefined>
}

export function createMcpServer(workspace: VararWorkspace, cwd: string): McpServer {
  const rel = (path: string) => relative(cwd, path)
  const edit = (e: FileEdit) => ({
    path: rel(e.path),
    line: e.range.start.line + 1,
    col: e.range.start.character + 1,
    oldText: e.oldText,
    newText: e.newText,
  })

  async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
    // A plugin-installed server starts in every project, Varar or not. Empty
    // answers there would read as "no steps yet"; say what is actually missing.
    if (!existsSync(join(cwd, 'varar.config.json'))) {
      throw new ToolError(
        `${cwd} has no varar.config.json, so Varar isn't set up here. To set it up, follow https://varar.dev/tutorials/get-started/ (in Claude Code: /varar:varar-setup).`,
      )
    }
    await workspace.refresh()
    switch (name) {
      case 'list_steps':
        return { steps: workspace.steps().map((s) => ({ ...s, file: rel(s.file) })) }
      case 'diagnostics': {
        const only = typeof args.path === 'string' ? resolve(cwd, args.path) : undefined
        const diagnostics = workspace
          .diagnostics()
          .filter((d) => only === undefined || d.path === only)
          .map((d) => ({ ...d, path: rel(d.path) }))
        return { diagnostics }
      }
      case 'plan_rename':
      case 'rename_step': {
        const plan = await workspace.rename(String(args.from), String(args.to))
        if (!plan.ok) throw new ToolError(plan.error)
        const written = name === 'rename_step' ? await workspace.apply(plan.edits) : []
        return { edits: plan.edits.map(edit), written: written.map(rel) }
      }
      case 'accept_drift':
        await workspace.acceptDrift(resolve(cwd, String(args.path)))
        return { accepted: String(args.path) }
      default:
        throw new ToolError(`Unknown tool "${name}".`)
    }
  }

  return {
    async handle(message) {
      const { id, method, params = {} } = message
      if (id === undefined) return undefined // a notification
      const ok = (result: unknown): Response => ({ jsonrpc: '2.0', id, result })
      switch (method) {
        case 'initialize': {
          const requested = String(params.protocolVersion)
          return ok({
            protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : LATEST,
            capabilities: { tools: {} },
            serverInfo: { name: 'varar', version: VERSION },
            instructions: INSTRUCTIONS,
          })
        }
        case 'ping':
          return ok({})
        case 'tools/list':
          return ok({ tools: TOOLS })
        case 'tools/call': {
          const args = (params.arguments ?? {}) as Record<string, unknown>
          try {
            const result = await call(String(params.name), args)
            return ok({
              content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
              structuredContent: result,
            })
          } catch (e) {
            // A refused rename is an answer the agent acts on, not a protocol
            // failure: MCP reports it as a tool result with isError.
            if (!(e instanceof ToolError)) throw e
            return ok({ content: [{ type: 'text', text: e.message }], isError: true })
          }
        }
        default:
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: `Unknown method "${method}"` },
          }
      }
    },
  }
}

class ToolError extends Error {}

export async function runMcp(cwd: string): Promise<void> {
  const server = createMcpServer(await openWorkspace(cwd), cwd)
  const lines = createInterface({ input: process.stdin })
  for await (const line of lines) {
    if (line.trim() === '') continue
    let message: Request
    try {
      message = JSON.parse(line) as Request
    } catch {
      write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
      continue
    }
    try {
      const response = await server.handle(message)
      if (response) write(response)
    } catch (e) {
      if (message.id === undefined) continue
      const text = e instanceof Error ? e.message : String(e)
      write({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: text } })
    }
  }
}

function write(message: object): void {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}
