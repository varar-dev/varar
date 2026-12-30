import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { hashSource, LOCK_HEADER, type OathResults } from '@varar/core'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { createMcpServer, rootFromArgv, updateNotice } from '../src/mcp.ts'
import { VERSION } from '../src/version.ts'
import { openWorkspace } from '../src/workspace.ts'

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

test('tools/list names the tools', async () => {
  const response = await (await server()).handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  const tools = (response?.result as { tools: { name: string }[] } | undefined)?.tools.map(
    (t) => t.name,
  )
  expect(tools).toEqual([
    'init',
    'list_steps',
    'diagnostics',
    'draft_step',
    'list_prose',
    'plan_rename',
    'rename_step',
    'accept_drift',
    'accept_mismatch',
    'add_to_group',
    'add_to_lock',
  ])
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
    // The sentence the near miss left as prose was the example's only sensor.
    expect.objectContaining({
      path: 'a.md',
      line: 3,
      col: 1,
      code: 'example-without-sensor',
      severity: 'warning',
    }),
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
  'varar-mcp speaks newline-delimited JSON-RPC over stdio (project from %s)',
  async (_, flag, env) => {
    const bin = resolve(import.meta.dirname, '../src/mcp-bin.ts')
    const args = [bin, ...flag, ...(flag.length > 0 ? [dir] : [])]
    const child = spawn(process.execPath, args, {
      cwd: tmpdir(),
      env: {
        ...process.env,
        CLAUDE_PROJECT_DIR: undefined,
        VARAR_NO_VERSION_CHECK: '1',
        ...env(dir),
      },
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

test('a newer release is announced once, beside the first tool result', async () => {
  const s = createMcpServer(await openWorkspace(dir), dir, {
    latestVersion: async () => '999.0.0',
    plugin: 'claude',
  })
  const texts = async () => {
    const response = await s.handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'list_steps' },
    })
    const result = response?.result as { content: { text: string }[]; structuredContent: unknown }
    expect(result.structuredContent).toHaveProperty('steps')
    return result.content.map((c) => c.text)
  }

  const first = await texts()
  expect(first).toHaveLength(2)
  expect(first[1]).toContain(
    `Varar 999.0.0 is released; these tools and the Varar skills are ${VERSION}`,
  )
  expect(first[1]).toContain('claude plugin update varar@varar')
  expect(await texts()).toHaveLength(1)
})

test('no announcement when the check fails or finds nothing newer', async () => {
  for (const latestVersion of [
    async () => VERSION,
    async () => undefined,
    async () => Promise.reject(new Error('offline')),
  ]) {
    const s = createMcpServer(await openWorkspace(dir), dir, { latestVersion })
    const response = await s.handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'list_steps' },
    })
    expect(response?.result).toMatchObject({ content: [{ type: 'text' }] })
    expect((response?.result as { content: unknown[] } | undefined)?.content).toHaveLength(1)
  }
})

test.each([
  ['0.9.1', '0.9.2', true],
  ['0.9.1', '0.10.0', true],
  ['0.9.1', '1.0.0', true],
  ['0.9.1', '0.9.1', false],
  ['0.10.0', '0.9.9', false],
  ['0.9.1', '0.9.2-beta.1', false],
  ['0.9.1', undefined, false],
])('updateNotice from %s with %s released: %s', (current, latest, expected) => {
  expect(updateNotice(current, latest, undefined) !== undefined).toBe(expected)
})

test('outside the Claude plugin, the notice says to raise the pinned version', () => {
  expect(updateNotice('0.9.1', '0.9.2', undefined)).toContain('raise the @varar/server version')
})

test("add_to_group writes the example's line to the group's selection file", async () => {
  writeFileSync(
    join(dir, 'varar.config.json'),
    '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"], "groups": { "smoke": { "select": "file", "path": "smoke.txt" } } }\n',
  )
  const result = await callTool('add_to_group', { group: 'smoke', path: 'a.md', line: 3 })
  expect(result.structuredContent).toEqual({
    file: 'smoke.txt',
    line: 'a.md\tGiven I greet "world"',
    changed: true,
  })
  expect(readFileSync(join(dir, 'smoke.txt'), 'utf8')).toBe('a.md\tGiven I greet "world"\n')
  expect((await callTool('add_to_group', { group: 'nope', path: 'a.md' })).isError).toBe(true)
})

// An oath written ahead of its code: one example, then a paragraph no step
// matches yet (lines 7 and 8).
function writeAhead() {
  writeFileSync(
    join(dir, 'a.md'),
    '# A\n\nGiven I greet "world"\n\n## Later\n\nThe moon answers.\nIt is polite\n',
  )
}

const lockFile = () => readFileSync(join(dir, 'varar.lock'), 'utf8')

async function refusal(args: Record<string, unknown>) {
  const result = await callTool('add_to_lock', args)
  expect(result.isError).toBe(true)
  return (result.content as { text: string }[]).map((c) => c.text).join('')
}

test('add_to_lock records a prose paragraph, creating varar.lock with the live examples too', async () => {
  writeAhead()
  const result = await callTool('add_to_lock', { path: 'a.md', line: 8 })
  expect(result.structuredContent).toEqual({
    file: 'varar.lock',
    line: 'a.md\tThe moon answers. It is polite',
    changed: true,
  })
  expect(lockFile()).toBe(
    `${LOCK_HEADER}\na.md\tGiven I greet "world"\na.md\tThe moon answers. It is polite\n`,
  )
})

test('a paragraph add_to_lock recorded is drift until a step matches it', async () => {
  writeAhead()
  // One server throughout: it re-reads the project before each call.
  const s = await server()
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await s.handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    })
    return response?.result as { structuredContent?: unknown }
  }
  const drift = async () => {
    const { diagnostics } = (await call('diagnostics')).structuredContent as {
      diagnostics: ReadonlyArray<{ code: string; line: number }>
    }
    return diagnostics.filter((d) => d.code === 'drift').map((d) => d.line)
  }
  await call('add_to_lock', { path: 'a.md', line: 7 })
  expect(await drift()).toEqual([7])
  writeFileSync(
    join(dir, 'a.steps.ts'),
    `stimulus('I greet {string}', () => {})\nsensor('The moon answers', () => {})\n`,
  )
  expect(await drift()).toEqual([])
})

test('add_to_lock appends to the entry varar.lock already has for the oath', async () => {
  writeAhead()
  // The lock is older than the oath: it does not record the live example, and
  // add_to_lock does not seed an entry that exists.
  writeFileSync(join(dir, 'varar.lock'), `${LOCK_HEADER}\na.md\tAn older paragraph\n`)
  await callTool('add_to_lock', { path: 'a.md', line: 7 })
  expect(lockFile()).toBe(
    `${LOCK_HEADER}\na.md\tAn older paragraph\na.md\tThe moon answers. It is polite\n`,
  )
})

test('add_to_lock keeps what varar.lock records for other oaths', async () => {
  writeAhead()
  writeFileSync(join(dir, 'varar.lock'), `${LOCK_HEADER}\nb.md\tSomething else\n`)
  await callTool('add_to_lock', { path: 'a.md', line: 7 })
  expect(lockFile()).toBe(
    `${LOCK_HEADER}\na.md\tGiven I greet "world"\na.md\tThe moon answers. It is polite\nb.md\tSomething else\n`,
  )
})

test('add_to_lock twice changes nothing', async () => {
  writeAhead()
  await callTool('add_to_lock', { path: 'a.md', line: 7 })
  const before = lockFile()
  const result = await callTool('add_to_lock', { path: 'a.md', line: 7 })
  expect(result.structuredContent).toEqual({
    file: 'varar.lock',
    line: 'a.md\tThe moon answers. It is polite',
    changed: false,
  })
  expect(lockFile()).toBe(before)
})

test('add_to_lock refuses a paragraph that already is an example', async () => {
  writeAhead()
  expect(await refusal({ path: 'a.md', line: 3 })).toBe(
    'a.md:3 already is an example: a run records it in varar.lock.',
  )
  expect(existsSync(join(dir, 'varar.lock'))).toBe(false)
})

test('add_to_lock refuses a paragraph in a section another example references', async () => {
  writeFileSync(
    join(dir, 'a.md'),
    '# A\n\n[Later](#later)\n\nGiven I greet "world"\n\n## Later\n\nThe moon answers.\n',
  )
  expect(await refusal({ path: 'a.md', line: 9 })).toBe(
    'a.md:9 is in a section another example references: it runs there.',
  )
  expect(existsSync(join(dir, 'varar.lock'))).toBe(false)
})

test('add_to_lock refuses a line outside every paragraph, a file that is no oath, and no line', async () => {
  writeAhead()
  expect(await refusal({ path: 'a.md', line: 1 })).toBe('a.md:1 is not in a paragraph.')
  expect(await refusal({ path: 'nope.txt', line: 1 })).toBe(
    "nope.txt is not an oath: the docs globs don't match it.",
  )
  // A whole oath cannot be recorded.
  expect(await refusal({ path: 'a.md' })).toBe('add_to_lock needs a line.')
  expect(existsSync(join(dir, 'varar.lock'))).toBe(false)
})

test.each([
  [['--root', '/p'], '/p'],
  [['--root=/p'], '/p'],
  [[], undefined],
  [['--root'], undefined],
  [['--root', '--other'], undefined],
])('rootFromArgv(%j) is %s', (argv, expected) => {
  expect(rootFromArgv(argv)).toBe(expected)
})

test('the server reports the version of @varar/server', async () => {
  const manifest = JSON.parse(
    readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8'),
  ) as { version: string }
  const response = await (await server()).handle({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18' },
  })
  expect(response?.result).toMatchObject({ serverInfo: { version: manifest.version } })
})

test('draft_step drafts a step definition for a sentence, guessing its role from its place in the example', async () => {
  writeFileSync(join(dir, 'a.md'), '# A\n\nGiven I greet "world"\n\nThe total is 42.\n')
  const drafted = (await callTool('draft_step', { text: 'The total is 42', path: 'a.md', line: 5 }))
    .structuredContent as { code: string; expression: string; language: string; role: string }
  expect(drafted.expression).toBe('The total is {int}')
  expect(drafted.language).toBe('typescript')
  // The last sentence of its example observes.
  expect(drafted.role).toBe('sensor')
  expect(drafted.code).toMatch(/^sensor\('The total is \{int\}'/)
  // The caller's role wins over the guess.
  const chosen = (
    await callTool('draft_step', {
      text: 'The total is 42',
      path: 'a.md',
      line: 5,
      role: 'stimulus',
    })
  ).structuredContent as { code: string }
  expect(chosen.code).toMatch(/^stimulus\(/)
  expect((await callTool('draft_step', { text: 'x', role: 'given' })).isError).toBe(true)
  // Without a place in an oath there is nothing to go by.
  const bare = (await callTool('draft_step', { text: 'I wave at "moon"' })).structuredContent as {
    expression: string
  }
  expect(bare.expression).toBe('I wave at {string}')
  expect((await callTool('draft_step', {})).isError).toBe(true)
  expect(readFileSync(join(dir, 'a.steps.ts'), 'utf8')).not.toContain('The total is')
})

test('list_prose reports, per section, the examples and the paragraphs that match no step', async () => {
  writeFileSync(
    join(dir, 'a.md'),
    [
      'An opening line of explanation.',
      '',
      '# A',
      '',
      'Given I greet "world"',
      '',
      '## Planned',
      '',
      'The moon answers.',
      'It is polite.',
      '',
      '- the greeting is "hi"',
      '- a list item that matches nothing',
      '',
    ].join('\n'),
  )
  writeFileSync(join(dir, 'b.md'), '# B\n\nNothing here runs.\n')
  expect((await callTool('list_prose')).structuredContent).toEqual({
    oaths: [
      {
        path: 'a.md',
        examples: 2,
        sections: [
          {
            headings: [],
            examples: 0,
            prose: [{ line: 1, text: 'An opening line of explanation.' }],
          },
          { headings: ['A'], examples: 1, prose: [] },
          {
            headings: ['A', 'Planned'],
            examples: 1,
            prose: [
              { line: 9, text: 'The moon answers.\nIt is polite.' },
              { line: 13, text: 'a list item that matches nothing' },
            ],
          },
        ],
      },
      {
        path: 'b.md',
        examples: 0,
        sections: [
          { headings: ['B'], examples: 0, prose: [{ line: 3, text: 'Nothing here runs.' }] },
        ],
      },
    ],
  })
  const one = (await callTool('list_prose', { path: 'b.md' })).structuredContent as {
    oaths: ReadonlyArray<{ path: string }>
  }
  expect(one.oaths.map((o) => o.path)).toEqual(['b.md'])
  expect((await callTool('list_prose', { path: 'nope.md' })).isError).toBe(true)
})

test('list_prose does not call a paragraph prose when a reference runs it elsewhere', async () => {
  writeFileSync(
    join(dir, 'a.md'),
    '# A\n\n## Setup\n\nGiven I greet "world"\n\n## Use\n\n[Setup](#setup)\n\nthe greeting is "hi"\n',
  )
  expect((await callTool('list_prose', { path: 'a.md' })).structuredContent).toEqual({
    oaths: [
      {
        path: 'a.md',
        examples: 1,
        sections: [
          { headings: ['A', 'Setup'], examples: 0, prose: [] },
          { headings: ['A', 'Use'], examples: 1, prose: [] },
        ],
      },
    ],
  })
})

test('init sets up a project that has no config, and the other tools then see it', async () => {
  rmSync(join(dir, 'varar.config.json'))
  rmSync(join(dir, 'a.steps.ts'))
  rmSync(join(dir, 'a.md'))
  writeFileSync(join(dir, 'package.json'), '{ "devDependencies": { "vitest": "^5.0.0" } }\n')
  const mcp = createMcpServer(await openWorkspace(dir), dir, { reopen: () => openWorkspace(dir) })
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await mcp.handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    })
    return response?.result as { structuredContent?: unknown; isError?: boolean; content: unknown }
  }

  const before = await call('list_steps')
  expect(before.isError).toBe(true)
  expect(JSON.stringify(before.content)).toContain('call the init tool')

  const dry = (await call('init', { dry_run: true })).structuredContent as { written: string[] }
  expect(dry.written).toContain('varar.config.json')
  expect(() => readFileSync(join(dir, 'varar.config.json'), 'utf8')).toThrow()

  const result = (await call('init')).structuredContent as {
    target: string
    reason: string
    written: string[]
    commands: string[]
  }
  expect(result.target).toBe('typescript-vitest')
  expect(result.reason).toBe('vitest in package.json')
  expect(result.written).toContain('src/varar/deep-thought.steps.ts')
  expect(result.commands.at(-1)).toBe('npx vitest run')

  // The workspace was opened before the config existed: it must see it now.
  const steps = (await call('list_steps')).structuredContent as { steps: { expression: string }[] }
  expect(steps.steps.map((s) => s.expression)).toEqual([
    'life, the universe and everything is {int}',
  ])
})

test('init names the targets when the project fits none, and refuses an unknown one', async () => {
  rmSync(join(dir, 'varar.config.json'))
  rmSync(join(dir, 'a.steps.ts'))
  const none = await callTool('init')
  expect(none.isError).toBe(true)
  expect(JSON.stringify(none.content)).toContain('Targets: typescript-vitest,')
  const unknown = await callTool('init', { target: 'cobol-junit' })
  expect(unknown.isError).toBe(true)
  expect(JSON.stringify(unknown.content)).toContain('unknown target')
})

// ADR 0024: accepting works from the run result, so the tests write one.
function writeResult(results: OathResults, group = ''): void {
  const file = join(dir, '.varar', group, `${results.oathPath}.json`)
  mkdirSync(resolve(file, '..'), { recursive: true })
  writeFileSync(file, JSON.stringify(results))
}

test('accept_mismatch rewrites the cells of the last run and copies its images', async () => {
  const oath = '# Fees\n\nThe fee is £2.50.\n\n![chart](images/chart.svg)\n'
  writeFileSync(join(dir, 'fees.md'), oath)
  mkdirSync(join(dir, '.varar/artifacts/fees.md'), { recursive: true })
  writeFileSync(join(dir, '.varar/artifacts/fees.md/5-actual.svg'), '<svg new/>')
  const at = (text: string) => ({ from: oath.indexOf(text), to: oath.indexOf(text) + text.length })
  writeResult({
    version: 3,
    oathPath: 'fees.md',
    sourceHash: hashSource(oath),
    examples: [
      {
        name: 'fee',
        status: 'failed',
        lines: [3],
        failure: {
          line: 3,
          message: 'm',
          stack: 's',
          cells: [{ ...at('£2.50'), actual: '£3.00', replacement: '£3.00' }],
        },
      },
      {
        name: 'chart',
        status: 'failed',
        lines: [5],
        failure: {
          line: 5,
          message: 'm',
          stack: 's',
          cells: [
            {
              ...at('images/chart.svg'),
              actual: '.varar/artifacts/fees.md/5-actual.svg',
              mediaType: 'image/svg+xml',
            },
          ],
        },
      },
    ],
  })

  const result = await callTool('accept_mismatch', { path: 'fees.md' })
  expect(result.structuredContent).toEqual({
    edits: [{ path: 'fees.md', line: 3, oldText: '£2.50', newText: '£3.00' }],
    copied: [{ from: '.varar/artifacts/fees.md/5-actual.svg', to: 'images/chart.svg' }],
    skipped: [],
  })
  expect(readFileSync(join(dir, 'fees.md'), 'utf8')).toBe(oath.replace('£2.50', '£3.00'))
  expect(readFileSync(join(dir, 'images/chart.svg'), 'utf8')).toBe('<svg new/>')
})

test('accept_mismatch accepts one example by line, and names what it skips', async () => {
  const oath = 'The fee is £2.50.\n\nThe mark is A1.\n'
  writeFileSync(join(dir, 'fees.md'), oath)
  const cell = (text: string, more: object) => ({
    from: oath.indexOf(text),
    to: oath.indexOf(text) + text.length,
    actual: 'x',
    ...more,
  })
  writeResult({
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
          cells: [cell('£2.50', { replacement: '£3' })],
        },
      },
      {
        name: 'mark',
        status: 'failed',
        lines: [3],
        failure: { line: 3, message: 'm', stack: 's', cells: [cell('A1', {})] },
      },
    ],
  })

  const one = await callTool('accept_mismatch', { path: 'fees.md', line: 3 })
  expect(one.structuredContent).toEqual({
    edits: [],
    copied: [],
    skipped: [
      { path: 'fees.md', line: 3, reason: 'the run did not say how the oath writes this value' },
    ],
  })
  expect(readFileSync(join(dir, 'fees.md'), 'utf8')).toBe(oath)
})

test('accept_mismatch refuses a result of a source that has changed, and a missing one', async () => {
  const oath = 'The fee is £2.50.\n'
  writeFileSync(join(dir, 'fees.md'), oath)
  writeResult({
    version: 3,
    oathPath: 'fees.md',
    sourceHash: hashSource('The fee was £2.50.\n'),
    examples: [
      {
        name: 'fee',
        status: 'failed',
        lines: [1],
        failure: {
          line: 1,
          message: 'm',
          stack: 's',
          cells: [{ from: 11, to: 16, actual: '£3', replacement: '£3' }],
        },
      },
    ],
  })
  const stale = await callTool('accept_mismatch', { path: 'fees.md' })
  expect(stale.structuredContent).toMatchObject({
    edits: [],
    skipped: [{ reason: 'the document changed since the run' }],
  })
  expect(readFileSync(join(dir, 'fees.md'), 'utf8')).toBe(oath)

  const missing = await callTool('accept_mismatch', { path: 'a.md' })
  expect(missing.isError).toBe(true)
})
