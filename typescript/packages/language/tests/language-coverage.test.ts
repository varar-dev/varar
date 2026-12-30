import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import languages from '../../../../languages.json' with { type: 'json' }
import vscodeManifest from '../../vscode/package.json' with { type: 'json' }
import { STEP_FILES } from '../../vscode/src/step-files.ts'
import { createTreeSitterScanner, languageIdForPath } from '../src/tree-sitter-scanner.ts'
import { createTestGrammarLoader } from './test-grammar-loader.ts'

// A cross-axis drift gate: adding a language port means wiring it into several
// places, and it is easy to forget one (Ruby shipped without a tree-sitter
// dialect and without doc tabs). These tests assert that every language in the
// single source of truth — languages.json — is present in the axes most prone
// to being forgotten: the tree-sitter authoring scanner and the docs code tabs.
// The build/release axes (Makefile, CI, release scopes, example projects) use a
// different granularity and are covered by make check per port.
//
// Prose is an axis too (#164): "identical in every port (TypeScript, Java,
// Kotlin, Python, Ruby)" was true when written and went stale three ports ago,
// because nothing read it. So any paragraph, list item or table that names
// three or more languages must name them all — or say, with a
// `ports: partial` comment, that leaving some out is the point.

const DOCS_DIR = fileURLToPath(new URL('../../website/src/content/docs', import.meta.url))
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url))

// Prose outside the website that enumerates ports, held to the same rule.
const OTHER_PROSE = ['README.md', '.claude/skills/adding-a-language-port/SKILL.md']

// How few languages a block may name before it reads as a list of them.
const LIST_THRESHOLD = 3

// The marker that exempts a block: `{/* ports: partial — reason */}` in MDX,
// `<!-- ports: partial — reason -->` in plain Markdown.
const PARTIAL_MARKER = /ports:\s*partial/

// Blank out fenced code and <Tabs> groups (code tabs are gated above, and code
// is not prose), keeping line numbers stable for the failure messages.
function proseOnly(source: string): string {
  const blank = (m: string) => '\n'.repeat(m.split('\n').length - 1)
  return source.replace(/```[\s\S]*?```/g, blank).replace(/<Tabs[\s\S]*?<\/Tabs>/g, blank)
}

// The prose blocks of a page — paragraphs, tables, and each list item on its
// own — with the line each starts on.
function proseBlocks(
  source: string,
): ReadonlyArray<{ readonly line: number; readonly text: string }> {
  const blocks: { line: number; text: string }[] = []
  let line = 1
  for (const part of proseOnly(source).split(/(\n\s*\n|\n(?=\s*[-*] ))/)) {
    if (part.trim() !== '') blocks.push({ line, text: part })
    line += part.split('\n').length - 1
  }
  return blocks
}

// Whole-word, case-sensitive: `Java` is not in `JavaScript`, `C#` is not `C`.
function mentions(text: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?<![\\w#])${escaped}(?![\\w#])`).test(text)
}

function readAllDocs(): ReadonlyArray<readonly [string, string]> {
  const out: [string, string][] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.md') || entry.name.endsWith('.mdx')) {
        out.push([path, readFileSync(path, 'utf8')])
      }
    }
  }
  walk(DOCS_DIR)
  return out
}

// The `.wasm` grammar basenames a file references (excluding web-tree-sitter's
// own runtime wasm).
function grammarWasms(path: string): ReadonlySet<string> {
  const text = readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
  return new Set(
    [...text.matchAll(/([\w-]+)\.wasm/g)]
      .map((m) => m[1])
      .filter((name): name is string => name !== undefined && name !== 'web-tree-sitter'),
  )
}

describe('language coverage (drift gate)', () => {
  test('every languages.json language has a tree-sitter dialect', async () => {
    for (const lang of languages) {
      const id = languageIdForPath(`example${lang.ext}`)
      expect(
        id,
        `no tree-sitter LanguageId maps the ${lang.label} extension "${lang.ext}"`,
      ).toBeDefined()
      // Building the scanner loads the dialect and its grammar wasm; it throws
      // if either the dialect (SPECS) or the test grammar loader is missing.
      await expect(
        createTreeSitterScanner(createTestGrammarLoader(), [id!]),
        `no tree-sitter dialect wired for ${lang.label}`,
      ).resolves.toBeDefined()
    }
  })

  test('every languages.json language states its toolchain prerequisite', () => {
    // The get-started tutorial renders these before step 1 (#62): a reader on
    // too old a runtime must learn the baseline there, not from a failure three
    // steps later. A port that adds itself to the manifest without a baseline
    // would render an empty bullet, so pin it here rather than in review.
    for (const lang of languages) {
      expect(
        lang.prerequisite?.toolchain,
        `${lang.label} has no prerequisite.toolchain`,
      ).toBeTruthy()
    }
  })

  test('the VS Code extension activates on, and syncs step files of, every language', () => {
    // The language server parses every language, but it only sees the open
    // step files the extension sends it — which stopped at four languages
    // while the dialects grew to eight (#164). Each language's conventional
    // step file (stepsPath) must match a STEP_FILES glob of that language, and
    // opening a file of that language must activate the extension.
    const failures: string[] = []
    for (const lang of languages) {
      const id = languageIdForPath(`example${lang.ext}`)
      if (!vscodeManifest.activationEvents.includes(`onLanguage:${id}`)) {
        failures.push(`vscode package.json has no activationEvent onLanguage:${id} (${lang.label})`)
      }
      const synced = STEP_FILES.some(
        (f) =>
          f.language === id &&
          f.glob.startsWith('**/*') &&
          lang.stepsPath.endsWith(f.glob.slice('**/*'.length)),
      )
      if (!synced) {
        failures.push(
          `vscode STEP_FILES has no ${id} glob matching ${lang.stepsPath} (${lang.label})`,
        )
      }
    }
    expect(failures, failures.join('\n')).toEqual([])
  })

  test('the grammar loaders and the VS Code bundler list the same grammars', () => {
    const nodeLoader = grammarWasms('../../server/src/node-grammar-loader.ts')
    const testLoader = grammarWasms('./test-grammar-loader.ts')
    const vscodeBundler = grammarWasms('../../vscode/esbuild.mjs')
    expect(testLoader).toEqual(nodeLoader)
    expect(vscodeBundler).toEqual(nodeLoader)
  })

  test('every <Tabs syncKey="lang"> group lists every language', () => {
    const labels = languages.map((l) => l.label)
    const failures: string[] = []
    for (const [path, source] of readAllDocs()) {
      // Each language-synced tab group must offer all languages, so a new port
      // (or a new group) can never silently omit one.
      const groups = source.split('<Tabs syncKey="lang">').slice(1)
      for (const group of groups) {
        const body = group.split('</Tabs>')[0] ?? ''
        for (const label of labels) {
          if (!body.includes(`label="${label}"`)) {
            failures.push(
              `${path.replace(DOCS_DIR, 'docs')}: a lang tab group is missing "${label}"`,
            )
          }
        }
      }
    }
    expect(failures, failures.join('\n')).toEqual([])
  })

  test('prose that lists languages lists every one of them', () => {
    const labels = languages.map((l) => l.label)
    const pages = [
      ...readAllDocs(),
      ...OTHER_PROSE.map(
        (p) => [`${REPO_ROOT}${p}`, readFileSync(`${REPO_ROOT}${p}`, 'utf8')] as const,
      ),
    ]
    const failures: string[] = []
    for (const [path, source] of pages) {
      for (const { line, text } of proseBlocks(source)) {
        if (PARTIAL_MARKER.test(text)) continue
        const named = labels.filter((label) => mentions(text, label))
        if (named.length < LIST_THRESHOLD || named.length === labels.length) continue
        const missing = labels.filter((label) => !named.includes(label))
        failures.push(
          `${path.replace(REPO_ROOT, '')}:${line} names ${named.join(', ')} but not ${missing.join(', ')}`,
        )
      }
    }
    expect(failures, failures.join('\n')).toEqual([])
  })

  test('every test runner table lists every language’s runners', () => {
    // A table keyed by runner ("| Runner | Accept drift with |") lists test
    // frameworks, not languages, so the prose gate above can't see a port go
    // missing from it — `dotnet test` did (#164).
    const runners = languages.flatMap((l) => l.runners)
    const failures: string[] = []
    for (const [path, source] of readAllDocs()) {
      for (const { line, text } of proseBlocks(source)) {
        if (!/^\s*\|\s*Runner\s*\|/.test(text)) continue
        for (const runner of runners) {
          if (!text.includes(runner)) {
            failures.push(
              `${path.replace(REPO_ROOT, '')}:${line} runner table is missing ${runner}`,
            )
          }
        }
      }
    }
    expect(failures, failures.join('\n')).toEqual([])
  })

  test('every conformance bundle has a fixture in every language, or says why not', () => {
    // A bundle is proven in a language only if that language has a step
    // fixture for it. Some cases can't be written in some languages — a
    // stimulus returning a number doesn't compile where the state is typed
    // (#172) — so a bundle may declare them in its bundle.json:
    //   { "inexpressible": { "<languages.json id>": "<why>" } }
    // The harness of a declared language skips the bundle; any other missing
    // fixture is a fail here, so an exemption can never be silent. TypeScript
    // generates the goldens and is never exempt.
    const bundlesDir = `${REPO_ROOT}conformance/bundles`
    const failures: string[] = []
    for (const bundle of readdirSync(bundlesDir, { withFileTypes: true })) {
      if (!bundle.isDirectory()) continue
      const dir = `${bundlesDir}/${bundle.name}`
      const files = readdirSync(dir)
      const manifest = files.includes('bundle.json')
        ? (JSON.parse(readFileSync(`${dir}/bundle.json`, 'utf8')) as {
            inexpressible?: Record<string, string>
          })
        : {}
      const inexpressible = manifest.inexpressible ?? {}
      for (const id of Object.keys(inexpressible)) {
        if (!languages.some((l) => l.id === id)) {
          failures.push(`${bundle.name}: bundle.json names "${id}", which is no languages.json id`)
        }
      }
      for (const lang of languages) {
        // Java fixtures are `<Stem>Steps.java` (javac wants the class name);
        // every other language uses `<stem>.steps.<ext>`.
        const hasFixture = files.some(
          (f) =>
            f.endsWith(`.steps${lang.ext}`) || (lang.id === 'java' && f.endsWith('Steps.java')),
        )
        const why = inexpressible[lang.id]
        if (lang.id === 'ts' && why !== undefined) {
          failures.push(
            `${bundle.name}: TypeScript generates the goldens and cannot be inexpressible`,
          )
        } else if (hasFixture && why !== undefined) {
          failures.push(
            `${bundle.name}: has a ${lang.label} fixture but calls ${lang.label} inexpressible`,
          )
        } else if (!hasFixture && !why) {
          failures.push(
            `${bundle.name}: no ${lang.label} fixture, and bundle.json gives no reason under inexpressible.${lang.id}`,
          )
        }
      }
    }
    expect(failures, failures.join('\n')).toEqual([])
  })

  test('every example project has a card linking to varar-examples', () => {
    // The example projects are published to varar-dev/varar-examples, one
    // directory each; a card linking into the monorepo instead is a port the
    // page still treats as unreleased (#164). The exception is a sample whose
    // registry is parked (its flag in release/lib.sh defaults to 0):
    // release/targets/72-varar-examples.sh leaves it out of the sync, so its
    // card must link into the monorepo — until the flag flips, and this fails
    // to say the card is stale.
    const PARKED_BY: Record<string, ReadonlyArray<string>> = {
      GO_MODULES_ENABLED: ['go-'],
      PUB_DEV_ENABLED: ['dart-', 'flutter-'],
    }
    const libSh = readFileSync(`${REPO_ROOT}release/lib.sh`, 'utf8')
    const parkedPrefixes = Object.entries(PARKED_BY).flatMap(([flag, prefixes]) => {
      const m = libSh.match(new RegExp(`^${flag}="\\$\\{${flag}:-(\\d)\\}"`, 'm'))
      if (!m) throw new Error(`release/lib.sh no longer defines ${flag}`)
      return m[1] === '1' ? [] : prefixes
    })
    const page = readFileSync(`${DOCS_DIR}/old/reference/example-projects.mdx`, 'utf8')
    const projects = readdirSync(`${REPO_ROOT}examples`, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name)
    const isParked = (p: string) => parkedPrefixes.some((prefix) => p.startsWith(prefix))
    const failures = [
      ...projects
        .filter((p) => !isParked(p))
        .filter((p) => !page.includes(`github.com/varar-dev/varar-examples/tree/main/${p})`))
        .map((p) => `no card links to varar-examples/tree/main/${p}`),
      ...projects
        .filter(isParked)
        .filter((p) => !page.includes(`github.com/varar-dev/varar/tree/main/examples/${p})`))
        .map((p) => `no card links to the parked sample in the monorepo: examples/${p}`),
      ...[...page.matchAll(/github\.com\/varar-dev\/varar\/tree\/main\/examples\/([\w-]+)/g)]
        .filter((m) => !isParked(m[1] ?? ''))
        .map((m) => `a card links into the monorepo: ${m[0]}`),
    ]
    expect(failures, failures.join('\n')).toEqual([])
  })
})
