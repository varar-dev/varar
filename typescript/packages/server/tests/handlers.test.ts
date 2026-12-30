import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadConfig } from '@varar/config'
import { expect, test } from 'vitest'
import { buildHandlers } from '../src/handlers.ts'
import { createNodeFileSystem } from '../src/node-file-system.ts'
import { createNodeGrammarLoader } from '../src/node-grammar-loader.ts'
import { createStore } from '../src/store.ts'

function tempWorkspace(setup: (dir: string) => void): { dir: string; cleanup: () => void } {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'varar-lsp-')))
  setup(dir)
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

async function makeStore(dir: string) {
  const config = await loadConfig(dir)
  const fs = createNodeFileSystem(dir)
  const store = createStore({ fs, config, grammarLoader: createNodeGrammarLoader() })
  await store.reindex()
  return store
}

test('hoverOnMd returns the matching step def expression and source location', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `stimulus('I have {int} cukes', () => {})
`,
    )
    writeFileSync(join(dir, 'b.md'), '# B\n\nGiven I have 5 cukes')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    // Cursor on line 3, character 12 (somewhere inside "I have 5 cukes")
    const result = h.hover({
      uri: `file://${join(dir, 'b.md')}`,
      // 0-based: source line 3 (Given) → LSP line 2
      position: { line: 2, character: 11 },
    })
    expect(result?.contents).toMatch(/I have \{int\} cukes/)
    expect(result?.contents).toContain('a.steps.ts')
  } finally {
    cleanup()
  }
})

test('definitionFromMd returns the steps.ts location for a matched step', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `stimulus('I have {int} cukes', () => {})
`,
    )
    writeFileSync(join(dir, 'b.md'), '# B\n\nGiven I have 5 cukes')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    const result = h.definition({
      uri: `file://${join(dir, 'b.md')}`,
      // 0-based: source line 3 (Given) → LSP line 2
      position: { line: 2, character: 11 },
    })
    expect(result).toHaveLength(1)
    const link = result[0]!
    expect(link.targetUri).toBe(`file://${join(dir, 'a.steps.ts')}`)
    expect(link.targetRange.start.line).toBe(0)
    // originSelectionRange covers the full matched substring (not just one word).
    expect(link.originSelectionRange.start.line).toBe(2)
    expect(link.originSelectionRange.end.line).toBe(2)
    expect(
      link.originSelectionRange.end.character - link.originSelectionRange.start.character,
    ).toBeGreaterThan(5)
  } finally {
    cleanup()
  }
})

test('hover on the second of two adjacent steps returns the second step (off-by-one regression)', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `stimulus('I greet {string}', () => {})
sensor('the greeting is {string}', () => {})
`,
    )
    writeFileSync(
      join(dir, 'b.md'),
      '# B\n\nGiven I greet "world"\nThen the greeting is "Hello, world!"\n',
    )
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    // 0-based: source line 4 is `Then the greeting is "Hello, world!"`, char 18 = "is"
    const result = h.hover({
      uri: `file://${join(dir, 'b.md')}`,
      position: { line: 3, character: 18 },
    })
    expect(result?.contents).toMatch(/the greeting is \{string\}/)
    expect(result?.contents).not.toMatch(/I greet \{string\}/)
  } finally {
    cleanup()
  }
})

test('stepAt resolves the step from a .md match and returns every matched site with values', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `stimulus('I greet {string}', () => {})
`,
    )
    writeFileSync(join(dir, 'a.md'), '# A\n\nGiven I greet "world"\n')
    writeFileSync(join(dir, 'b.md'), '# B\n\nWhen I greet "Aslak"\n')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    // Cursor on line 3 (0-based 2), character 11 — inside the matched range
    // of the .md "Given I greet \"world\"" sentence.
    const result = h.stepAt({
      uri: `file://${join(dir, 'a.md')}`,
      position: { line: 2, character: 11 },
    })
    expect(result).not.toBeNull()
    expect(result?.expression).toBe('I greet {string}')
    expect(result?.stepDefUri).toBe(`file://${join(dir, 'a.steps.ts')}`)
    expect(result?.matches).toHaveLength(2)
    const values = result?.matches.map((m) => m.paramValues[0]).sort()
    expect(values).toEqual(['"Aslak"', '"world"'])
    // paramRanges highlight the value only: each range is two characters
    // narrower than its quoted paramValue (the surrounding quotes are dropped).
    for (const m of result?.matches ?? []) {
      const range = m.paramRanges[0]
      const value = m.paramValues[0]
      if (!range || value === undefined) throw new Error('expected range and value')
      expect(range.end.character - range.start.character).toBe(value.length - 2)
    }
  } finally {
    cleanup()
  }
})

test('stepAt resolves the step from a .ts cucumber-expression literal position', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `stimulus('I greet {string}', () => {})
`,
    )
    writeFileSync(join(dir, 'a.md'), '# A\n\nGiven I greet "world"\n')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    // 0-based: line 0, character 12 — inside the 'I greet {string}' literal.
    const result = h.stepAt({
      uri: `file://${join(dir, 'a.steps.ts')}`,
      position: { line: 0, character: 12 },
    })
    expect(result).not.toBeNull()
    expect(result?.expression).toBe('I greet {string}')
    expect(result?.matches).toHaveLength(1)
    expect(result?.matches[0]?.paramValues).toEqual(['"world"'])
  } finally {
    cleanup()
  }
})

test('stepAt returns null when the cursor is on plain prose, outside any step', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(join(dir, 'a.md'), '# A\n\nThis is just prose, no step here.\n')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    const result = h.stepAt({
      uri: `file://${join(dir, 'a.md')}`,
      position: { line: 2, character: 5 },
    })
    expect(result).toBeNull()
  } finally {
    cleanup()
  }
})

test('renameStep (literal-only) produces a cascade across the step def + every match site', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `stimulus('I greet {string}', () => {})
`,
    )
    writeFileSync(join(dir, 'a.md'), '# A\n\nGiven I greet "world"\n')
    writeFileSync(join(dir, 'b.md'), '# B\n\nWhen I greet "Aslak"\n')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    // Cursor on line 0 character 12 of a.steps.ts → inside 'I greet {string}'.
    // The user types the new expression directly.
    const result = h.renameStep({
      uri: `file://${join(dir, 'a.steps.ts')}`,
      position: { line: 0, character: 12 },
      newName: 'I welcome {string}',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.stepDef.newExpression).toBe('I welcome {string}')
    expect(result.sites).toHaveLength(2)
    // The captured values ("world" and "Aslak") survive intact.
    const newTexts = result.sites.map((s) => s.newText).sort()
    expect(newTexts).toEqual(['I welcome "Aslak"', 'I welcome "world"'])
  } finally {
    cleanup()
  }
})

test('planRename returns added/removed fates so the client can prompt', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `stimulus('I greet {string}', () => {})
`,
    )
    writeFileSync(join(dir, 'a.md'), '# A\n\nGiven I greet "world"\n')
    writeFileSync(join(dir, 'b.md'), '# B\n\nWhen I greet "Aslak"\n')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    const plan = h.planRename({
      uri: `file://${join(dir, 'a.steps.ts')}`,
      position: { line: 0, character: 12 },
      newName: 'I greet {string} {int} times',
    })
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.newExpression).toBe('I greet {string} {int} times')
    expect(plan.matches).toHaveLength(2)
    expect(plan.paramFates).toEqual([
      {
        kind: 'kept',
        oldIndex: 0,
        newIndex: 0,
        oldName: 'string',
        newName: 'string',
        nameUnchanged: true,
      },
      { kind: 'added', newIndex: 1, name: 'int' },
    ])
  } finally {
    cleanup()
  }
})

// #120: renaming `the payment should be captured` to `the payment is captured`
// turned an intro paragraph nobody edited into an example. The plan says so, so
// the client can ask before applying.
test('planRename lists the sentences the new expression would capture', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(join(dir, 'a.steps.ts'), `sensor('the payment should be captured', () => {})\n`)
    writeFileSync(
      join(dir, 'transfer.md'),
      '# Transfer\n\nA buyer pays once. When the payment is captured, each owner is due.\n\n' +
        '## Paying\n\nMaya pays, and the payment should be captured.\n',
    )
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    const plan = h.planRename({
      uri: `file://${join(dir, 'a.steps.ts')}`,
      position: { line: 0, character: 10 },
      newName: 'the payment is captured',
    })
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    // The renamed site itself is a match, not a capture.
    expect(plan.matches).toHaveLength(1)
    expect(plan.captured).toEqual([
      {
        uri: `file://${join(dir, 'transfer.md')}`,
        range: { start: { line: 2, character: 24 }, end: { line: 2, character: 47 } },
        text: 'the payment is captured',
      },
    ])
  } finally {
    cleanup()
  }
})

test('planRename captures nothing when the new expression matches only its own sites', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(join(dir, 'a.steps.ts'), `stimulus('I greet {string}', () => {})\n`)
    writeFileSync(join(dir, 'a.md'), '# A\n\nGiven I greet "world"\n')
  })
  try {
    const store = await makeStore(dir)
    const plan = buildHandlers(store).planRename({
      uri: `file://${join(dir, 'a.steps.ts')}`,
      position: { line: 0, character: 12 },
      newName: 'I welcome {string}',
    })
    expect(plan.ok && plan.captured).toEqual([])
  } finally {
    cleanup()
  }
})

test('planRename surfaces a type change as kept + nameUnchanged:false (the client prompts for the new value)', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `const { stimulus } = steps(() => ({})).param('airport', /[A-Z]{3}/)
stimulus('I fly to {string}', () => {})
`,
    )
    writeFileSync(join(dir, 'a.md'), '# A\n\nGiven I fly to "world"\n')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    const plan = h.planRename({
      uri: `file://${join(dir, 'a.steps.ts')}`,
      position: { line: 1, character: 12 },
      newName: 'I fly to {airport}',
    })
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.paramFates).toEqual([
      {
        kind: 'kept',
        oldIndex: 0,
        newIndex: 0,
        oldName: 'string',
        newName: 'airport',
        nameUnchanged: false,
      },
    ])
  } finally {
    cleanup()
  }
})

test('planRename emits a handlerSync that adds a new typed arg when a parameter is added', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `stimulus('I greet {string}', (ctx, name: string) => {})
`,
    )
    writeFileSync(join(dir, 'a.md'), '# A\n\nGiven I greet "world"\n')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    const plan = h.planRename({
      uri: `file://${join(dir, 'a.steps.ts')}`,
      position: { line: 0, character: 12 },
      newName: 'I greet {string} {int} times',
    })
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.handlerSync).toBeDefined()
    // The added {int} gets its friendly name (`count`) + the right TS type.
    expect(plan.handlerSync?.newText).toBe('ctx, name: string, count: number')
  } finally {
    cleanup()
  }
})

test('planRename emits a handlerSync that drops a removed arg', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `stimulus('I greet {string} loudly', (ctx, name: string) => {})
`,
    )
    writeFileSync(join(dir, 'a.md'), '# A\n\nGiven I greet "world" loudly\n')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    const plan = h.planRename({
      uri: `file://${join(dir, 'a.steps.ts')}`,
      position: { line: 0, character: 12 },
      newName: 'I greet loudly',
    })
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.handlerSync?.newText).toBe('ctx')
  } finally {
    cleanup()
  }
})

test('planRename emits a handlerSync that swaps the TS type when a param type changes', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `const { stimulus } = steps(() => ({})).param('airport', /[A-Z]{3}/)
stimulus('I fly to {string}', (ctx, name: string) => {})
`,
    )
    writeFileSync(join(dir, 'a.md'), '# A\n\nGiven I fly to "world"\n')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    const plan = h.planRename({
      uri: `file://${join(dir, 'a.steps.ts')}`,
      position: { line: 1, character: 12 },
      newName: 'I fly to {airport}',
    })
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    // The {airport} type has type:null → defaults to 'string'. Name becomes
    // 'airport' since there is no FRIENDLY_NAMES override.
    expect(plan.handlerSync?.newText).toBe('ctx, airport: string')
  } finally {
    cleanup()
  }
})

test('renaming a .py step syncs the def parameters in python shape', async () => {
  // Same fixture shape as the .ts handlerSync test (param addition), but the
  // step lives in a .py file: sync now fires and renders python source. The
  // cursor is in the .steps.py file itself (not a .md sentence) so the new
  // expression is used verbatim — mirrors the .ts sibling test's call shape.
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.py"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.py'),
      '@stimulus("I greet {string}")\ndef _(state, user):\n    pass\n',
    )
    writeFileSync(join(dir, 'a.md'), '# A\n\nGiven I greet "world"\n')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    // 0-based: character 13 lands inside the 'I greet {string}' literal
    // (after the '@stimulus("' prefix).
    const plan = h.planRename({
      uri: `file://${join(dir, 'a.steps.py')}`,
      position: { line: 0, character: 13 },
      newName: 'I greet {string} {int} times',
    })
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.handlerSync).toBeDefined()
    // Kept param reused verbatim; added {int} param rendered python-style.
    expect(plan.handlerSync?.newText).toBe('state, user, count: int')
  } finally {
    cleanup()
  }
})

test('renderExpressionText rebuilds a sentence from an expression + captured values', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `const { stimulus } = steps(() => ({})).param('airport', /[A-Z]{3}/)
`,
    )
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    const rendered = h.renderExpressionText({
      expression: 'I drive from {airport} to {airport}',
      values: ['LHR', 'JFK'],
      oldExpression: 'I fly from {airport} to {airport}',
      oldText: 'I fly from LHR to JFK',
    })
    expect(rendered.ok).toBe(true)
    if (!rendered.ok) return
    expect(rendered.text).toBe('I drive from LHR to JFK')
  } finally {
    cleanup()
  }
})

test('renameStep refuses when a parameter is added (Phase 4 territory)', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `stimulus('I greet {string}', () => {})
`,
    )
    writeFileSync(join(dir, 'a.md'), '# A\n\nGiven I greet "world"\n')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    const result = h.renameStep({
      uri: `file://${join(dir, 'a.steps.ts')}`,
      position: { line: 0, character: 12 },
      newName: 'I greet {string} {int} times',
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toMatch(/adding a parameter/)
  } finally {
    cleanup()
  }
})

test('renameStep from a .md uses CucumberExpressionGenerator on the new sentence', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `stimulus('I greet {string}', () => {})
`,
    )
    writeFileSync(join(dir, 'a.md'), '# A\n\nGiven I greet "world"\n')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    // The user F2'd in a.md and typed a new sentence.
    const result = h.renameStep({
      uri: `file://${join(dir, 'a.md')}`,
      position: { line: 2, character: 11 },
      newName: 'I welcome "world"',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.stepDef.newExpression).toBe('I welcome {string}')
    expect(result.sites[0]?.newText).toBe('I welcome "world"')
  } finally {
    cleanup()
  }
})

test('completions: returns a snippet item per registered step, replacing from line start when no keyword is present', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `stimulus('I have {int} cukes', () => {})
stimulus('I greet {string}', () => {})
`,
    )
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    const items = h.completions({
      uri: `file://${join(dir, 'b.md')}`,
      position: { line: 2, character: 5 },
      linePrefix: 'I gr',
    })
    expect(items).toHaveLength(2)
    const greet = items.find((i) => i.label === 'I greet {string}')!
    // biome-ignore lint/suspicious/noTemplateCurlyInString: VSCode snippet tab-stop syntax, not a template literal
    expect(greet.insertText).toBe('I greet ${1:"value"}')
    expect(greet.filterText).toBe('I greet')
    // No leading keyword → replace from the start of the line.
    expect(greet.range.start.character).toBe(0)
    expect(greet.range.end.character).toBe(5)
  } finally {
    cleanup()
  }
})

test('completions: replace range starts at the first non-whitespace of the line (no keyword sniffing)', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `stimulus('I greet {string}', () => {})
`,
    )
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    // The line is indented by two spaces (e.g. inside a list item). The
    // replace range should start AT the first non-whitespace character; any
    // leading "Given" / "When" etc. gets replaced too — the user owns the
    // narration around the snippet.
    const items = h.completions({
      uri: `file://${join(dir, 'b.md')}`,
      position: { line: 2, character: 12 },
      linePrefix: '  Given I gr',
    })
    expect(items).toHaveLength(1)
    expect(items[0]?.range.start.character).toBe(2)
    expect(items[0]?.range.end.character).toBe(12)
  } finally {
    cleanup()
  }
})

test('completions: a custom {airport} type uses its name as the placeholder', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `const { stimulus } = steps(() => ({})).param('airport', /[A-Z]{3}/)
stimulus('I fly to {airport}', () => {})
`,
    )
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    const items = h.completions({
      uri: `file://${join(dir, 'b.md')}`,
      position: { line: 0, character: 0 },
      linePrefix: '',
    })
    // biome-ignore lint/suspicious/noTemplateCurlyInString: VSCode snippet tab-stop syntax, not a template literal
    expect(items[0]?.insertText).toBe('I fly to ${1:airport}')
  } finally {
    cleanup()
  }
})

test('completions: returns nothing for non-.md files', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `stimulus('I greet {string}', () => {})
`,
    )
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    const items = h.completions({
      uri: `file://${join(dir, 'a.steps.ts')}`,
      position: { line: 0, character: 0 },
      linePrefix: '',
    })
    expect(items).toEqual([])
  } finally {
    cleanup()
  }
})

test('generateSnippet turns selected text into a step-definition stub (verbatim, no keyword strip)', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    // No uri/position provided — defaults to 'stimulus'.
    const snippet = h.generateSnippet({ text: 'Given I greet "world"' })
    // No Given/When/Then heuristics — the selection IS the expression.
    expect(snippet.expression).toBe('Given I greet {string}')
    expect(snippet.fullCode).toMatch(/^stimulus\(/m)
  } finally {
    cleanup()
  }
})

test('generateSnippet infers stimulus role when position is before a sensor and nothing else exists', async () => {
  // before=[], after=['sensor'] → inferStepRole → 'stimulus'
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(join(dir, 'a.steps.ts'), `sensor('the greeting is {string}', () => {})\n`)
    writeFileSync(join(dir, 'b.md'), '# B\n\nThen the greeting is "Hello, world!"\n')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    // 0-based position on line 1 (empty line), before the sensor step on line 2.
    const snippet = h.generateSnippet({
      text: 'I greet "world"',
      uri: `file://${join(dir, 'b.md')}`,
      position: { line: 1, character: 0 },
    })
    expect(snippet.fullCode).toMatch(/^stimulus\(/m)
  } finally {
    cleanup()
  }
})

test('generateSnippet infers sensor role when position is after all matched steps', async () => {
  // before=['stimulus'], after=[] → inferStepRole → 'sensor'
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(join(dir, 'a.steps.ts'), `stimulus('I greet {string}', () => {})\n`)
    writeFileSync(join(dir, 'b.md'), '# B\n\nGiven I greet "world"\n')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    // 0-based position on line 3 (past the last matched step on line 2).
    const snippet = h.generateSnippet({
      text: 'the greeting is "Hello, world!"',
      uri: `file://${join(dir, 'b.md')}`,
      position: { line: 3, character: 0 },
    })
    expect(snippet.fullCode).toMatch(/^sensor\(/m)
  } finally {
    cleanup()
  }
})

test('generateSnippet picks python when it is the only configured step language', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.py"] }\n',
    )
    writeFileSync(join(dir, 'a.steps.py'), '@stimulus("existing")\ndef _(state):\n    pass\n')
    writeFileSync(join(dir, 'b.md'), '# B\n\nGiven I have 5 cukes')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    const result = h.generateSnippet({ text: 'I have 5 cukes' })
    expect(result.language).toBe('python')
    expect(result.fullCode).toContain('@stimulus("I have {int} cukes")')
    expect(result.fullCode).toContain('def _(state, count: int):')
  } finally {
    cleanup()
  }
})

test('generateSnippet resolves multi-language by file count, ties by config order', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts", "**/*.steps.py"] }\n',
    )
    // Two python files vs one typescript file: python wins on count.
    writeFileSync(join(dir, 'a.steps.ts'), `stimulus('x', () => {})\n`)
    writeFileSync(join(dir, 'p1.steps.py'), '@stimulus("p1")\ndef _(state):\n    pass\n')
    writeFileSync(join(dir, 'p2.steps.py'), '@stimulus("p2")\ndef _(state):\n    pass\n')
    writeFileSync(join(dir, 'b.md'), '# B\n\nGiven x')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    expect(h.generateSnippet({ text: 'I greet "bob"' }).language).toBe('python')
  } finally {
    cleanup()
  }
})

test('generateSnippet tie-breaks to the first language in config.steps order', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.py", "**/*.steps.ts"] }\n',
    )
    writeFileSync(join(dir, 'a.steps.ts'), `stimulus('x', () => {})\n`)
    writeFileSync(join(dir, 'p1.steps.py'), '@stimulus("p1")\ndef _(state):\n    pass\n')
    writeFileSync(join(dir, 'b.md'), '# B\n\nGiven x')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    expect(h.generateSnippet({ text: 'hello' }).language).toBe('python')
  } finally {
    cleanup()
  }
})

test('generateSnippet honors a config snippets template override for the picked language', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.py"], "snippets": { "python": "PY:{{expression}}" } }\n',
    )
    writeFileSync(join(dir, 'a.steps.py'), '@stimulus("existing")\ndef _(state):\n    pass\n')
    writeFileSync(join(dir, 'b.md'), '# B\n\nGiven x')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    expect(h.generateSnippet({ text: 'I have 5 cukes' }).fullCode).toBe('PY:I have {int} cukes')
  } finally {
    cleanup()
  }
})

test('diagnosticsFor does NOT emit anything for a keyword-led but unmatched sentence', async () => {
  // No Given/When/Then heuristic — step-def generation is selection-driven.
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(join(dir, 'b.md'), '# B\n\nGiven I have 5 cukes')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    const diags = h.diagnosticsFor(`file://${join(dir, 'b.md')}`)
    // Nothing about the sentence — only that the oath as a whole runs nothing.
    expect(diags.map((d) => d.code)).toEqual(['oath-without-examples'])
  } finally {
    cleanup()
  }
})

// Reference blocks (ADR 0016): a link-only block that splices an oath section
// in. Three oaths: fees.md references a section of shared/library.md, which in
// turn references a section of shared/billing.md.
function referenceWorkspace(dir: string): void {
  writeFileSync(
    join(dir, 'varar.config.json'),
    '{ "docs": { "include": ["varar/**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
  )
  writeFileSync(
    join(dir, 'a.steps.ts'),
    `stimulus('The library holds {string}', () => {})
stimulus('Fees are enabled', () => {})
stimulus('Maya borrows {string}', () => {})
`,
  )
  mkdirSync(join(dir, 'varar', 'shared'), { recursive: true })
  writeFileSync(
    join(dir, 'varar', 'shared', 'library.md'),
    '# Shared\n\n## A stocked library\n\nThe library holds "Dune".\n\n[Fees are enabled](./billing.md#fees-are-enabled)\n',
  )
  writeFileSync(
    join(dir, 'varar', 'shared', 'billing.md'),
    '# Billing\n\n## Fees are enabled\n\nFees are enabled.\n',
  )
  writeFileSync(
    join(dir, 'varar', 'fees.md'),
    '# Late fees\n\n[A stocked library](./shared/library.md#a-stocked-library)\n\nMaya borrows "Emma".\n\n[Everything in billing](./shared/billing.md)\n\n[Not an oath](https://example.com/library)\n',
  )
}

test('definition on a reference block lands on the heading it names', async () => {
  const { dir, cleanup } = tempWorkspace(referenceWorkspace)
  try {
    const h = buildHandlers(await makeStore(dir))
    // 0-based: source line 3 is the reference block → LSP line 2.
    const links = h.definition({
      uri: `file://${join(dir, 'varar', 'fees.md')}`,
      position: { line: 2, character: 5 },
    })
    expect(links).toHaveLength(1)
    const link = links[0]!
    expect(link.targetUri).toBe(`file://${join(dir, 'varar', 'shared', 'library.md')}`)
    // `## A stocked library` is source line 3 of library.md → LSP line 2.
    expect(link.targetRange.start.line).toBe(2)
    expect(link.targetRange.start.character).toBe(0)
    // The whole link is the origin, so cmd-hover underlines all of it.
    expect(link.originSelectionRange.start).toEqual({ line: 2, character: 0 })
    expect(link.originSelectionRange.end.line).toBe(2)
  } finally {
    cleanup()
  }
})

test('definition on a whole-file reference lands on the top of that file', async () => {
  const { dir, cleanup } = tempWorkspace(referenceWorkspace)
  try {
    const h = buildHandlers(await makeStore(dir))
    // Source line 7 is `[Everything in billing](./shared/billing.md)`.
    const links = h.definition({
      uri: `file://${join(dir, 'varar', 'fees.md')}`,
      position: { line: 6, character: 3 },
    })
    expect(links).toHaveLength(1)
    expect(links[0]?.targetUri).toBe(`file://${join(dir, 'varar', 'shared', 'billing.md')}`)
    expect(links[0]?.targetRange.start).toEqual({ line: 0, character: 0 })
  } finally {
    cleanup()
  }
})

test('hover on a reference block shows the steps it splices in, nested references resolved', async () => {
  const { dir, cleanup } = tempWorkspace(referenceWorkspace)
  try {
    const h = buildHandlers(await makeStore(dir))
    const result = h.hover({
      uri: `file://${join(dir, 'varar', 'fees.md')}`,
      position: { line: 2, character: 5 },
    })
    expect(result?.contents).toBe(
      [
        '**A stocked library** · `./shared/library.md#a-stocked-library`',
        '',
        '1. The library holds "Dune"',
        // Pulled in by library.md's own reference, so it says where from.
        '2. Fees are enabled — from `billing.md`',
      ].join('\n'),
    )
  } finally {
    cleanup()
  }
})

test('hover on a whole-file reference is titled by the file and lists every step in it', async () => {
  const { dir, cleanup } = tempWorkspace(referenceWorkspace)
  try {
    const h = buildHandlers(await makeStore(dir))
    const result = h.hover({
      uri: `file://${join(dir, 'varar', 'fees.md')}`,
      position: { line: 6, character: 3 },
    })
    expect(result?.contents).toBe(
      ['**billing.md** · `./shared/billing.md`', '', '1. Fees are enabled'].join('\n'),
    )
  } finally {
    cleanup()
  }
})

test('a link-only block whose target is not an oath is prose: no hover, no definition', async () => {
  const { dir, cleanup } = tempWorkspace(referenceWorkspace)
  try {
    const h = buildHandlers(await makeStore(dir))
    const uri = `file://${join(dir, 'varar', 'fees.md')}`
    // Source line 9 is `[Not an oath](https://example.com/library)`.
    expect(h.hover({ uri, position: { line: 8, character: 3 } })).toBeNull()
    expect(h.definition({ uri, position: { line: 8, character: 3 } })).toEqual([])
  } finally {
    cleanup()
  }
})

test('a broken reference is a diagnostic on the block, through the ordinary rail', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    referenceWorkspace(dir)
    writeFileSync(
      join(dir, 'varar', 'broken.md'),
      '# Broken\n\n[Gone](./shared/gone.md#setup)\n\nMaya borrows "Emma".\n',
    )
  })
  try {
    const h = buildHandlers(await makeStore(dir))
    const diags = h.diagnosticsFor(`file://${join(dir, 'varar', 'broken.md')}`)
    expect(diags.map((d) => d.code)).toEqual(['reference-not-found'])
    // Index ranges are 1-based; the server shifts them for the wire.
    expect(diags[0]?.range.start.line).toBe(3)
    expect(diags[0]?.severity).toBe('error')
    // And go-to-definition has nowhere to go — the squiggle says why.
    expect(
      h.definition({
        uri: `file://${join(dir, 'varar', 'broken.md')}`,
        position: { line: 2, character: 3 },
      }),
    ).toEqual([])
  } finally {
    cleanup()
  }
})

test('hover on a reference whose anchor is ambiguous says so instead of previewing both sections', async () => {
  // An ambiguous anchor splices nothing in (ambiguous-anchor is an error on
  // the block), so a preview of "both" sections would show steps that never run.
  const { dir, cleanup } = tempWorkspace((dir) => {
    referenceWorkspace(dir)
    writeFileSync(
      join(dir, 'varar', 'shared', 'twice.md'),
      '# Twice\n\n## Setup\n\nThe library holds "Dune".\n\n## Setup\n\nFees are enabled.\n',
    )
    writeFileSync(
      join(dir, 'varar', 'ambiguous.md'),
      '# Ambiguous\n\n[Setup](./shared/twice.md#setup)\n',
    )
  })
  try {
    const h = buildHandlers(await makeStore(dir))
    const uri = `file://${join(dir, 'varar', 'ambiguous.md')}`
    const result = h.hover({ uri, position: { line: 2, character: 3 } })
    expect(result?.contents).toBe(
      [
        '**Setup** · `./shared/twice.md#setup`',
        '',
        '_Ambiguous: 2 headings share this anchor (lines 3, 7), so nothing is spliced in._',
      ].join('\n'),
    )
    // Definition still offers both headings, so the reader can see the clash.
    expect(h.definition({ uri, position: { line: 2, character: 3 } })).toHaveLength(2)
    expect(h.diagnosticsFor(uri).map((d) => d.code)).toEqual(['ambiguous-anchor'])
  } finally {
    cleanup()
  }
})

// Issue #116: renaming a step whose expression carries an optional group used
// to write the NOTATION into the document — `sent to 1 checkout(s)` — which
// matches neither branch. The example stayed live (other sentences in the
// paragraph still matched), so nothing failed: the sensor simply never ran
// again. Each site must keep the branch it already used.
test('renameStep writes each site the way that site spells an optional group', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `sensor('sent to {int} checkout(s)', () => 0)
`,
    )
    writeFileSync(join(dir, 'singular.md'), '# A\n\nThey are sent to 1 checkout today.\n')
    writeFileSync(join(dir, 'plural.md'), '# B\n\nThey are sent to 3 checkouts today.\n')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    const result = h.renameStep({
      uri: `file://${join(dir, 'a.steps.ts')}`,
      position: { line: 0, character: 12 },
      newName: 'handed {int} checkout(s) to pay',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.sites.map((s) => s.newText).sort()).toEqual([
      'handed 1 checkout to pay',
      'handed 3 checkouts to pay',
    ])
  } finally {
    cleanup()
  }
})

// The same, for an alternation — the idiom that lets a step open a sentence
// (issue #118), and so the one most likely to meet a rename.
test('renameStep writes each site the way that site spells an alternation', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `stimulus('The/the visitor checks out', () => {})
`,
    )
    writeFileSync(join(dir, 'upper.md'), '# A\n\nThe visitor checks out.\n')
    writeFileSync(join(dir, 'lower.md'), '# B\n\nFinally the visitor checks out.\n')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    const result = h.renameStep({
      uri: `file://${join(dir, 'a.steps.ts')}`,
      position: { line: 0, character: 12 },
      newName: 'The/the visitor pays',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.sites.map((s) => s.newText).sort()).toEqual([
      'The visitor pays',
      'the visitor pays',
    ])
  } finally {
    cleanup()
  }
})

// A group with no counterpart in the old expression has no evidence behind it.
// Refusing a rename is a minor annoyance; silently deleting an assertion is not.
test('renameStep refuses to invent a branch for a newly added optional group', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      `sensor('sent to {int} checkout', () => 0)
`,
    )
    writeFileSync(join(dir, 'a.md'), '# A\n\nThey are sent to 1 checkout today.\n')
  })
  try {
    const store = await makeStore(dir)
    const h = buildHandlers(store)
    const result = h.renameStep({
      uri: `file://${join(dir, 'a.steps.ts')}`,
      position: { line: 0, character: 12 },
      newName: 'sent to {int} checkout(s)',
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain('cannot tell which way to write "(s)"')
  } finally {
    cleanup()
  }
})

// Standard textDocument/rename (any LSP client, agents included): the same
// engine as var/planRename, minus anything that needs the author to answer.
function greetWorkspace(extra?: (dir: string) => void) {
  return tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(join(dir, 'a.steps.ts'), `stimulus('I greet {string}', () => {})\n`)
    writeFileSync(join(dir, 'a.md'), '# A\n\nGiven I greet "world"\n')
    writeFileSync(join(dir, 'b.md'), '# B\n\nWhen I greet "Aslak"\n')
    extra?.(dir)
  })
}

const IN_EXPRESSION = { line: 0, character: 12 }

test('prepareRename offers the expression inside its quotes in a step file', async () => {
  const { dir, cleanup } = greetWorkspace()
  try {
    const h = buildHandlers(await makeStore(dir))
    const uri = `file://${join(dir, 'a.steps.ts')}`
    expect(h.prepareRename({ uri, position: IN_EXPRESSION })).toEqual({
      range: { start: { line: 0, character: 10 }, end: { line: 0, character: 26 } },
      placeholder: 'I greet {string}',
    })
  } finally {
    cleanup()
  }
})

test('prepareRename offers the matched sentence text in an oath, and nothing on prose', async () => {
  const { dir, cleanup } = greetWorkspace()
  try {
    const h = buildHandlers(await makeStore(dir))
    const uri = `file://${join(dir, 'a.md')}`
    expect(h.prepareRename({ uri, position: { line: 2, character: 10 } })).toEqual({
      range: { start: { line: 2, character: 6 }, end: { line: 2, character: 21 } },
      placeholder: 'I greet "world"',
    })
    expect(h.prepareRename({ uri, position: { line: 0, character: 2 } })).toBeNull()
  } finally {
    cleanup()
  }
})

test('rename from a step file rewrites the expression and every sentence it matches', async () => {
  const { dir, cleanup } = greetWorkspace()
  try {
    const h = buildHandlers(await makeStore(dir))
    const result = h.rename({
      uri: `file://${join(dir, 'a.steps.ts')}`,
      position: IN_EXPRESSION,
      newName: 'I welcome {string}',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const byFile = result.edits.map((e) => [e.uri.slice(`file://${dir}/`.length), e.newText])
    expect(byFile.sort()).toEqual([
      ['a.md', 'I welcome "world"'],
      ['a.steps.ts', 'I welcome {string}'],
      ['b.md', 'I welcome "Aslak"'],
    ])
  } finally {
    cleanup()
  }
})

test('rename from an oath derives the new expression from the edited sentence', async () => {
  const { dir, cleanup } = greetWorkspace()
  try {
    const h = buildHandlers(await makeStore(dir))
    const result = h.rename({
      uri: `file://${join(dir, 'a.md')}`,
      position: { line: 2, character: 10 },
      newName: 'I welcome "world"',
    })
    expect(result.ok && result.edits.map((e) => e.newText).sort()).toEqual([
      'I welcome "Aslak"',
      'I welcome "world"',
      'I welcome {string}',
    ])
  } finally {
    cleanup()
  }
})

test('rename that removes a parameter drops its value from every sentence', async () => {
  const { dir, cleanup } = greetWorkspace()
  try {
    const h = buildHandlers(await makeStore(dir))
    const result = h.rename({
      uri: `file://${join(dir, 'a.steps.ts')}`,
      position: IN_EXPRESSION,
      newName: 'I greet everyone',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const sentences = result.edits.filter((e) => e.uri.endsWith('.md')).map((e) => e.newText)
    expect(sentences).toEqual(['I greet everyone', 'I greet everyone'])
  } finally {
    cleanup()
  }
})

test('rename refuses to add a parameter, since no sentence has a value for it', async () => {
  const { dir, cleanup } = greetWorkspace()
  try {
    const h = buildHandlers(await makeStore(dir))
    const result = h.rename({
      uri: `file://${join(dir, 'a.steps.ts')}`,
      position: IN_EXPRESSION,
      newName: 'I greet {string} {int} times',
    })
    expect(result).toEqual({
      ok: false,
      error:
        'Renaming to "I greet {string} {int} times" adds {int}, and every sentence needs a value for it, which a plain rename can\'t ask for.',
    })
  } finally {
    cleanup()
  }
})

test('rename refuses to turn explanation into an example (#120), and says where', async () => {
  const { dir, cleanup } = greetWorkspace((dir) => {
    writeFileSync(join(dir, 'c.md'), '# C\n\nWhen I welcome "you", nothing runs.\n')
  })
  try {
    const h = buildHandlers(await makeStore(dir))
    const result = h.rename({
      uri: `file://${join(dir, 'a.steps.ts')}`,
      position: IN_EXPRESSION,
      newName: 'I welcome {string}',
    })
    expect(result).toEqual({
      ok: false,
      error: `"I welcome {string}" would also match a sentence that is explanation today, making it an example: ${join(dir, 'c.md')}:3. Reword it first, or choose another expression.`,
    })
  } finally {
    cleanup()
  }
})

test('examples says where each example starts and ends, a list as one', async () => {
  const { dir, cleanup } = tempWorkspace((dir) => {
    writeFileSync(
      join(dir, 'varar.config.json'),
      '{ "docs": { "include": ["**/*.md"], "exclude": [] }, "steps": ["**/*.steps.ts"] }\n',
    )
    writeFileSync(
      join(dir, 'a.steps.ts'),
      "stimulus('I have {int} cukes', () => {})\nsensor('I am full', () => {})\n",
    )
    writeFileSync(
      join(dir, 'b.md'),
      [
        '# B', //            0
        '', //               1
        '- I have 5 cukes', // 2  one example: the items of a list
        '- I am full', //      3
        '', //                 4
        'I have 2 cukes', //   5  a paragraph is an example of its own
        '', //                 6
        'I have 3 cukes', //   7  and so is the next
        '',
      ].join('\n'),
    )
  })
  try {
    const h = buildHandlers(await makeStore(dir))
    const lines = h
      .examples(`file://${join(dir, 'b.md')}`)
      .map((e) => [e.range.start.line, e.range.end.line])
    expect(lines).toEqual([
      [2, 3],
      [5, 5],
      [7, 7],
    ])
    expect(h.examples(`file://${join(dir, 'a.steps.ts')}`)).toEqual([])
  } finally {
    cleanup()
  }
})
