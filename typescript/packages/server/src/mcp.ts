import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { acceptMismatches } from './accept.ts'
import { runInit } from './init/run.ts'
import { isOathResults } from './run-results.ts'
import { VERSION } from './version.ts'
import { type FileEdit, openWorkspace, type VararWorkspace } from './workspace.ts'

// `varar-mcp`: a Model Context Protocol server over stdio, for coding agents.
// It exposes the language server's engine as tools: the steps there are,
// what is wrong across the oaths, and renaming a step so every sentence
// follows.
//
// Hand-rolled rather than built on the MCP SDK: five tools need initialize,
// tools/list and tools/call, and the SDK would bring its own dependency tree
// to every `npx -p @varar/server varar-mcp`. Messages are newline-delimited JSON-RPC 2.0.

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
  'Varar runs Markdown oaths: a sentence that matches a step expression runs as part of an example, the rest is prose. ' +
  'Before adding a step, call list_steps and reuse one. Never hand-edit a step expression: rename_step ' +
  'rewrites the definition and every sentence it matches, where a missed sentence would silently become prose. ' +
  'After editing oaths or steps, call diagnostics. In a project with no varar.config.json, init sets Varar up.'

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
    name: 'init',
    description:
      "Set Varar up in this project: varar.config.json, a first oath in varar/ with its step definition, and what the test framework needs to run them. Never overwrites a file; one it cannot edit safely is left alone and the text to add is in the report. Then run the returned commands: they install what was added and run the tests. Without a target the project's own files decide; when they fit more than one, or none, the answer lists the targets to choose from: ask the user.",
    inputSchema: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          description:
            'The language and test framework, e.g. typescript-vitest, python-pytest, java-junit-maven. Omit to detect it.',
        },
        dry_run: { type: 'boolean', description: 'Report what would be written; write nothing.' },
      },
    },
  },
  {
    name: 'list_steps',
    description:
      'Every step definition: its expression, whether it is a stimulus (changes state) or a sensor (observes it), where it is defined, and how many sentences use it. Check this before writing a new step, to reuse one rather than add a near-duplicate.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'diagnostics',
    description:
      'Problems across all oaths, without running the tests: drift (a paragraph that used to be an example and is now prose), ambiguous matches, broken references, near misses (a sentence that would match a step but for its capital first letter), examples with no sensor, and steps no sentence matches.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Only this oath (relative path). Default: all.' },
      },
    },
  },
  {
    name: 'draft_step',
    description:
      "Draft a step definition for a sentence that matches no step yet: the code to paste into a step file, in the project's step language and house template, with the sentence's numbers and quoted strings turned into parameters. Writes nothing. Check list_steps first: an existing step may only need the sentence reworded. Pass the oath and line to have the role guessed from where the sentence sits in its example: the last sentence is a sensor, any other a stimulus. The answer names the role; pass `role` to choose it yourself.",
    inputSchema: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: 'The sentence, or the part of it the step should match.',
        },
        path: { type: 'string', description: 'The oath the sentence is in (relative path).' },
        line: { type: 'number', description: 'The line (1-based) the sentence is on.' },
        role: {
          type: 'string',
          enum: ['stimulus', 'sensor'],
          description: 'The role to draft it with. Default: guessed from path and line.',
        },
      },
      required: ['text'],
    },
  },
  {
    name: 'list_prose',
    description:
      'What each oath runs and what it only says, section by section: the number of examples, and every paragraph that matches no step, with its line and text. After writing an oath before its steps exist, read this and account for each paragraph: it is explanation, or it still needs a step. A section that is meant to hold an example and has none shows here with examples: 0.',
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
  {
    name: 'accept_mismatch',
    description:
      "Make an oath say what the software did, from the last test run's result: each mismatched cell's text is replaced by the actual value, and an image the run produced is copied over the one the oath points at. Run the tests first. Only when the software is right and the oath is out of date; when the software is wrong, fix the software. Answers every replacement and copy it made, and every cell it skipped with the reason. An example stops at its first failing step, so run the tests again afterwards.",
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'The oath, relative path.' },
        line: {
          type: 'number',
          description: 'A line (1-based) of the example to accept. Omit to accept the whole oath.',
        },
        group: {
          type: 'string',
          description: 'The group the run picked with VARAR_GROUP, when it picked one.',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'add_to_group',
    description:
      'Add an example, or a whole oath, to a group whose selector is a selection file (varar.config.json `groups`, `"select": "file"`). Writes the example\'s varar.lock line, so never write one by hand. For a `tag` group, put a tag comment above the example instead.',
    inputSchema: {
      type: 'object',
      properties: {
        group: { type: 'string', description: 'The group, as varar.config.json names it.' },
        path: { type: 'string', description: 'The oath, relative path.' },
        line: {
          type: 'number',
          description: 'A line (1-based) inside the example. Omit to add the whole oath.',
        },
      },
      required: ['group', 'path'],
    },
  },
  {
    name: 'add_to_lock',
    description:
      'Record a paragraph in varar.lock as an example before any step matches it. Drift then fails the run, and shows in diagnostics, until a step does. Use it on each paragraph of an oath written ahead of its implementation that is meant to run, so none can stay prose unnoticed. Refuses a paragraph that already is an example.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'The oath, relative path.' },
        line: { type: 'number', description: 'A line (1-based) inside the paragraph.' },
      },
      required: ['path', 'line'],
    },
  },
] as const

export type McpServer = {
  handle(message: Request): Promise<Response | undefined>
}

// How the server learns the newest released version: undefined when it can't
// (offline, opted out). A port, so the server itself never touches the network.
export type LatestVersion = () => Promise<string | undefined>

// What to tell the agent when a newer Varar is out, or undefined when these
// tools are current. `plugin` says who installed the server, which decides the
// command that updates it: only the Claude Code plugin has one.
export function updateNotice(
  current: string,
  latest: string | undefined,
  plugin: string | undefined,
): string | undefined {
  if (latest === undefined || !isNewer(latest, current)) return undefined
  const how =
    plugin === 'claude'
      ? 'To update, the user runs `claude plugin marketplace update varar && claude plugin update varar@varar` then /reload-plugins. Turning on auto-update for the varar marketplace (/plugin > Marketplaces) keeps it current.'
      : 'To update, raise the @varar/server version in the MCP configuration that starts this server, and refresh the skills with `npx skills add varar-dev/varar`.'
  return `Varar ${latest} is released; these tools and the Varar skills are ${current}. ${how} Tell the user once, then carry on.`
}

// Released versions only: anything that isn't x.y.z (a prerelease, a typo in
// a registry answer) is never "newer".
function isNewer(candidate: string, current: string): boolean {
  const parse = (v: string) => /^(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number)
  const a = parse(candidate)
  const b = parse(current)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return (a[i] ?? 0) > (b[i] ?? 0)
  }
  return false
}

export type McpOptions = {
  readonly latestVersion?: LatestVersion
  readonly plugin?: string
  // Open the workspace again. The config is read when a workspace opens, so
  // one opened before varar.config.json existed must be reopened once it does.
  readonly reopen?: () => Promise<VararWorkspace>
}

export function createMcpServer(
  opened: VararWorkspace,
  cwd: string,
  options: McpOptions = {},
): McpServer {
  const configPath = join(cwd, 'varar.config.json')
  let workspace = opened
  let configured = existsSync(configPath)
  // Asked once, when the server starts, and never awaited: a tool call must
  // not wait on the network. The notice rides on the first result after the
  // answer is in, once, so it informs without nagging.
  let notice: string | undefined
  options.latestVersion?.().then(
    (latest) => {
      notice = updateNotice(VERSION, latest, options.plugin)
    },
    () => {},
  )
  const takeNotice = (): { type: 'text'; text: string }[] => {
    if (notice === undefined) return []
    const text = notice
    notice = undefined
    return [{ type: 'text', text }]
  }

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
    if (name === 'init') return init(args)
    if (!existsSync(configPath)) {
      throw new ToolError(
        `${cwd} has no varar.config.json, so Varar isn't set up here. To set it up, call the init tool (in Claude Code: /varar:varar-setup).`,
      )
    }
    if (!configured && options.reopen) workspace = await options.reopen()
    configured = true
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
      case 'draft_step': {
        if (typeof args.text !== 'string' || args.text.trim() === '') {
          throw new ToolError('draft_step needs the sentence as `text`.')
        }
        const path = typeof args.path === 'string' ? resolve(cwd, args.path) : undefined
        const line = typeof args.line === 'number' ? args.line : undefined
        if (args.role !== undefined && args.role !== 'stimulus' && args.role !== 'sensor') {
          throw new ToolError('draft_step takes `role` as "stimulus" or "sensor".')
        }
        return workspace.draftStep(args.text, path, line, args.role)
      }
      case 'list_prose': {
        const only = typeof args.path === 'string' ? resolve(cwd, args.path) : undefined
        const oaths = [...workspace.prose()]
          .filter(([path]) => only === undefined || path === only)
          .map(([path, report]) => ({ path: rel(path), ...report }))
          .sort((a, b) => a.path.localeCompare(b.path))
        if (only !== undefined && oaths.length === 0) {
          throw new ToolError(`${String(args.path)} is not an oath: the docs globs don't match it.`)
        }
        return { oaths }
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
      case 'accept_mismatch':
        return acceptMismatch(args)
      case 'add_to_group': {
        const line = typeof args.line === 'number' ? args.line : undefined
        const result = await workspace.addToGroup(
          String(args.group),
          resolve(cwd, String(args.path)),
          line,
        )
        if (!result.ok) throw new ToolError(result.error)
        return { file: rel(result.file), line: result.line, changed: result.changed }
      }
      case 'add_to_lock': {
        if (typeof args.line !== 'number') throw new ToolError('add_to_lock needs a line.')
        const result = await workspace.addToLock(resolve(cwd, String(args.path)), args.line)
        if (!result.ok) throw new ToolError(result.error)
        return { file: rel(result.file), line: result.line, changed: result.changed }
      }
      default:
        throw new ToolError(`Unknown tool "${name}".`)
    }
  }

  async function acceptMismatch(args: Record<string, unknown>): Promise<unknown> {
    const path = relative(cwd, resolve(cwd, String(args.path))).replaceAll('\\', '/')
    const group = typeof args.group === 'string' ? `${args.group}/` : ''
    const resultPath = join(cwd, '.varar', `${group}${path}.json`)
    let results: unknown
    try {
      results = JSON.parse(readFileSync(resultPath, 'utf8'))
    } catch {
      throw new ToolError(`${path} has no run result (${rel(resultPath)}). Run the tests first.`)
    }
    if (!isOathResults(results)) {
      throw new ToolError(`${rel(resultPath)} is not a run result this version reads.`)
    }
    return acceptMismatches(
      results,
      {
        read: async (p) => {
          try {
            return readFileSync(join(cwd, p), 'utf8')
          } catch {
            return undefined
          }
        },
        write: async (p, text) => writeFileSync(join(cwd, p), text, 'utf8'),
        copy: async (from, to) => {
          mkdirSync(dirname(join(cwd, to)), { recursive: true })
          copyFileSync(join(cwd, from), join(cwd, to))
        },
      },
      typeof args.line === 'number' ? { line: args.line } : undefined,
    )
  }

  function init(args: Record<string, unknown>): unknown {
    const result = runInit(cwd, VERSION, {
      target: typeof args.target === 'string' ? args.target : undefined,
      dryRun: args.dry_run === true,
    })
    if (result.ok) return result
    const candidates = result.candidates.map((c) => `${c.target} (${c.reason})`)
    throw new ToolError(
      [
        `init: ${result.error}.`,
        ...(candidates.length > 0 ? [`It looks like: ${candidates.join(', ')}.`] : []),
        `Targets: ${result.targets.join(', ')}.`,
      ].join(' '),
    )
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
              content: [{ type: 'text', text: JSON.stringify(result, null, 2) }, ...takeNotice()],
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

// The newest @varar/server on npm. Sends nothing but the request for a public
// document; any failure (offline, a proxy, a slow registry) is "don't know".
const npmLatest: LatestVersion = async () => {
  const response = await fetch('https://registry.npmjs.org/@varar/server/latest', {
    signal: AbortSignal.timeout(3000),
  })
  if (!response.ok) return undefined
  const body = (await response.json()) as { version?: unknown }
  return typeof body.version === 'string' ? body.version : undefined
}

// `--root <dir>` or `--root=<dir>`: the project, when the host does not start
// the server inside it. Undefined when the flag is absent or has no value.
export function rootFromArgv(argv: ReadonlyArray<string>): string | undefined {
  for (const [i, token] of argv.entries()) {
    if (token.startsWith('--root=')) return token.slice('--root='.length)
    const next = argv[i + 1]
    if (token === '--root' && next !== undefined && !next.startsWith('--')) return next
  }
  return undefined
}

export async function runMcp(cwd: string, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const checks = env.VARAR_NO_VERSION_CHECK === undefined && env.CI === undefined
  const server = createMcpServer(await openWorkspace(cwd), cwd, {
    reopen: () => openWorkspace(cwd),
    ...(checks ? { latestVersion: npmLatest } : {}),
    ...(env.VARAR_AGENT_PLUGIN ? { plugin: env.VARAR_AGENT_PLUGIN } : {}),
  })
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
