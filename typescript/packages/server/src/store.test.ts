import { LOCK_HEADER, parseLockFile } from '@varar/core'
import { DEFAULT_SNIPPET_TEMPLATE } from '@varar/language'
import { describe, expect, it } from 'vitest'
import { buildHandlers } from './handlers.ts'
import { createNodeGrammarLoader } from './node-grammar-loader.ts'
import { createStore, type FileSystem } from './store.ts'

function fakeFs(files: Record<string, string>): FileSystem {
  const map = new Map(Object.entries(files))
  return {
    async list(globs) {
      // Minimal matcher: support '**/*.ext' by extension suffix.
      const exts = globs.include.map((g) => g.slice(g.lastIndexOf('.')))
      return [...map.keys()].filter((p) => exts.some((e) => p.endsWith(e)))
    },
    async read(path) {
      const v = map.get(path)
      if (v === undefined) throw new Error(`no such file: ${path}`)
      return v
    },
    async write(path, content) {
      map.set(path, content)
    },
    async copy() {},
    matches(path, globs) {
      const exts = globs.include.map((g) => g.slice(g.lastIndexOf('.')))
      return exts.some((e) => path.endsWith(e))
    },
  }
}

const config = {
  docs: { include: ['**/*.md'], exclude: [] },
  steps: ['**/*.steps.ts'],
  snippets: { typescript: DEFAULT_SNIPPET_TEMPLATE },
  groups: {},
  diagnostics: {},
}

const grammarLoader = createNodeGrammarLoader()

describe('createStore over a FileSystem', () => {
  it('indexes matches from in-memory step + var files', async () => {
    const fs = fakeFs({
      '/s.steps.ts': `stimulus('I greet {string}', (ctx, name: string) => {})\n`,
      '/hello.md': `# Hi\n\nFirst I greet "world" okay?\n`,
    })
    const store = createStore({ fs, config, grammarLoader })
    await store.reindex()
    const matches = store.index().matches.filter((m) => m.oathPath === '/hello.md')
    expect(matches.length).toBeGreaterThan(0)
  })

  it('reflects a written file on reindex', async () => {
    const fs = fakeFs({ '/s.steps.ts': '', '/a.md': '# none\n' })
    const store = createStore({ fs, config, grammarLoader })
    await store.reindex()
    expect(store.index().matches.length).toBe(0)
    await fs.write('/s.steps.ts', `stimulus('I greet {string}', () => {})`)
    await fs.write('/a.md', `I greet "x"`)
    await store.reindex()
    expect(store.index().matches.length).toBeGreaterThan(0)
  })

  it('recognises oath docs by the docs globs, including unsaved buffers', async () => {
    const fs = fakeFs({ '/s.steps.ts': '', '/hello.md': '# Hi\n' })
    const store = createStore({ fs, config, grammarLoader })
    await store.reindex()
    // A saved oath and an unsaved buffer that matches `docs` are both var docs;
    // a `.steps.ts` is not (it doesn't match the `**/*.md` docs glob).
    expect(store.isDoc('/hello.md')).toBe(true)
    expect(store.isDoc('/never/written/draft.md')).toBe(true)
    expect(store.isDoc('/s.steps.ts')).toBe(false)
  })

  it('surfaces a drift warning for a baseline example that no longer matches', async () => {
    // The baseline says "The vault is sealed" was an example; no step matches
    // it now → drift.
    const fs = fakeFs({
      '/s.steps.ts': `stimulus('I open the vault', () => {})\n`,
      '/vault.md': 'The vault is sealed.\n',
      '/varar.lock': `${LOCK_HEADER}\nvault.md\tThe vault is sealed\n`,
    })
    const store = createStore({ fs, config, grammarLoader })
    await store.reindex()
    const drift = store.index().diagnostics.filter((d) => d.code === 'drift')
    expect(drift).toHaveLength(1)
    expect(drift[0]?.oathPath).toBe('/vault.md')
    expect(drift[0]?.severity).toBe('warning')
    expect(drift[0]?.message).toContain('The vault is sealed')
  })

  // Starts from a version 2 varar.lock.json, so this also covers the migration:
  // accepting writes varar.lock, which every reader then prefers (ADR 0017).
  it('addToGroup appends the example at a line to a file group, once', async () => {
    const fs = fakeFs({
      '/s.steps.ts': `stimulus('I greet {string}', () => {})\n`,
      '/hello.md': `# Hi\n\nI greet "world"\n`,
    })
    const groups = {
      smoke: { select: 'file' as const, path: 'smoke.txt' },
      fast: { select: 'tag' as const, tags: ['fast'] },
    }
    const store = createStore({ fs, config: { ...config, groups }, grammarLoader, root: '' })
    await store.reindex()
    expect(store.fileGroups()).toEqual(['smoke'])
    expect(await store.addToGroup('smoke', '/hello.md', 3)).toEqual({
      ok: true,
      file: '/smoke.txt',
      line: 'hello.md\tI greet "world"',
      changed: true,
    })
    expect(await store.addToGroup('smoke', '/hello.md', 3)).toMatchObject({ changed: false })
    expect(await fs.read('/smoke.txt')).toBe('hello.md\tI greet "world"\n')
    expect(await store.addToGroup('fast', '/hello.md', 3)).toMatchObject({ ok: false })
  })

  it('addToGroup is refused without a project root (the browser)', async () => {
    const fs = fakeFs({ '/hello.md': '# Hi\n' })
    const groups = { smoke: { select: 'file' as const, path: 'smoke.txt' } }
    const store = createStore({ fs, config: { ...config, groups }, grammarLoader })
    await store.reindex()
    expect(await store.addToGroup('smoke', '/hello.md')).toEqual({
      ok: false,
      error: 'Adding to a group needs a project on disk.',
    })
  })

  it('acceptDrift re-records the baseline so the drift clears on reindex', async () => {
    const lock = {
      version: 2,
      oaths: {
        'vault.md': { sourceHash: 'fnv1a:0', examples: [{ name: 'The vault is sealed', line: 1 }] },
      },
    }
    const fs = fakeFs({
      '/s.steps.ts': `stimulus('I open the vault', () => {})\n`,
      '/vault.md': 'The vault is sealed.\n',
      '/varar.lock.json': JSON.stringify(lock),
    })
    const store = createStore({ fs, config, grammarLoader })
    await store.reindex()
    expect(store.index().diagnostics.filter((d) => d.code === 'drift')).toHaveLength(1)
    await store.acceptDrift('/vault.md')
    await store.reindex()
    expect(store.index().diagnostics.filter((d) => d.code === 'drift')).toHaveLength(0)
    // The now-prose paragraph is gone from the persisted baseline.
    expect(parseLockFile(await fs.read('/varar.lock'))?.oaths['vault.md']).toEqual({
      paragraphs: [],
    })
  })

  // #118: the editor flags a sentence that opens with a step but capitalised,
  // and carries the fix — the capitalised word as an alternative, inserted
  // just inside the expression's opening quote in the step file.
  it('flags a near miss with a fix that edits the step definition', async () => {
    const fs = fakeFs({
      '/s.steps.ts': `stimulus('the visitor checks out', () => {})\n`,
      '/shop.md': 'The visitor checks out.\n',
    })
    const store = createStore({ fs, config, grammarLoader })
    await store.reindex()
    const [d] = buildHandlers(store)
      .diagnosticsFor('file:///shop.md')
      .filter((x) => x.code === 'near-miss')
    expect(d?.severity).toBe('warning')
    expect(d?.message).toContain('"The/the visitor checks out"')
    expect(d?.data).toEqual({
      uri: 'file:///s.steps.ts',
      range: { start: { line: 1, character: 11 }, end: { line: 1, character: 11 } },
      newText: 'The/',
    })
  })

  it('warns, in the step file, about a step no sentence matches', async () => {
    const fs = fakeFs({
      '/s.steps.ts': `stimulus('I open the vault', () => {})\nsensor('the vault is empty', () => {})\n`,
      '/vault.md': 'I open the vault.\n',
    })
    const store = createStore({ fs, config, grammarLoader })
    await store.reindex()
    const orphans = store.index().diagnostics.filter((d) => d.code === 'orphan-step')
    expect(orphans).toEqual([
      {
        oathPath: '/s.steps.ts',
        code: 'orphan-step',
        severity: 'warning',
        message: 'No sentence in any oath matches this step: "the vault is empty".',
        range: { start: { line: 2, character: 8 }, end: { line: 2, character: 28 } },
      },
    ])
    expect(buildHandlers(store).diagnosticsFor('file:///s.steps.ts')).toHaveLength(1)

    await fs.write('/vault.md', 'I open the vault.\n\nThen the vault is empty.\n')
    await store.reindex()
    expect(store.index().diagnostics.filter((d) => d.code === 'orphan-step')).toEqual([])
  })

  // An ambiguous sentence leaves all its candidates unmatched. Calling each of
  // them dead would bury the one real problem.
  it('reports no orphan step while the workspace has an error', async () => {
    const fs = fakeFs({
      '/s.steps.ts': `stimulus('I have {int} cukes', () => {})\nstimulus('I have 5 cukes', () => {})\n`,
      '/cukes.md': 'I have 5 cukes.\n',
    })
    const store = createStore({ fs, config, grammarLoader })
    await store.reindex()
    const codes = store.index().diagnostics.map((d) => d.code)
    expect(codes).toContain('ambiguous-match')
    expect(codes).not.toContain('orphan-step')
  })

  it('no drift warning when the baseline example still matches', async () => {
    const fs = fakeFs({
      '/s.steps.ts': `stimulus('I open the vault', () => {})\n`,
      '/vault.md': 'I open the vault.\n',
      '/varar.lock': `${LOCK_HEADER}\nvault.md\tI open the vault\n`,
    })
    const store = createStore({ fs, config, grammarLoader })
    await store.reindex()
    expect(store.index().diagnostics.filter((d) => d.code === 'drift')).toHaveLength(0)
  })

  it('snippetTemplate takes a language and returns undefined when it is not configured', async () => {
    const fs = fakeFs({ '/s.steps.ts': '', '/a.md': '# none\n' })
    const store = createStore({ fs, config, grammarLoader })
    await store.reindex()
    expect(store.snippetTemplate('typescript')).toBe(DEFAULT_SNIPPET_TEMPLATE)
    expect(store.snippetTemplate('python')).toBeUndefined()
  })

  it('indexes a TS-only workspace after the language-set-derived scanner signature change', async () => {
    // `steps` matches only `.steps.ts` files, so the store derives a
    // `['typescript']` language set from disk and builds the tree-sitter
    // scanner for just that grammar.
    const fs = fakeFs({
      '/s.steps.ts': `stimulus('I greet {string}', (ctx, name: string) => {})\n`,
      '/hello.md': `# Hi\n\nFirst I greet "world" okay?\n`,
    })
    const store = createStore({ fs, config, grammarLoader })
    await store.reindex()
    const matches = store.index().matches.filter((m) => m.oathPath === '/hello.md')
    expect(matches.length).toBeGreaterThan(0)
  })
})
