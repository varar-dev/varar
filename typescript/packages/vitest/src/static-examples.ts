import { emptyWorkspace, type OathWorkspace, type Registry } from '@varar/core'
import { buildWorkspaceIndex, createTreeSitterScanner, type StepDefScanner } from '@varar/language'
import { planOath } from '@varar/runner'
import { createNodeGrammarLoader } from './node-grammar-loader.ts'

// The tree-sitter scanner is created once and reused across every oath the
// plugin transforms: Parser.init and grammar loading are async and would
// otherwise repeat per file. createTreeSitterScanner caches dialects per
// loader, so reusing one loader keeps the grammar wasm loaded once.
let scannerPromise: Promise<StepDefScanner> | undefined
function stepDefScanner(): Promise<StepDefScanner> {
  scannerPromise ??= createTreeSitterScanner(createNodeGrammarLoader())
  return scannerPromise
}

type StepFiles = DiscoverInput['stepFiles']

// The registry scanned from the step files, kept for as long as they read the
// same. Every oath the plugin transforms plans against the same step files, and
// scanning them with tree-sitter cost far more than planning a typical oath —
// once per oath, it made loading a project cost its oath count times its step
// files (#130). Keyed by content rather than mtime: the plugin hands over what
// it just read, and comparing that is cheap next to a scan.
let cachedRegistry: { readonly key: string; readonly registry: Registry } | undefined

export async function stepRegistry(stepFiles: StepFiles): Promise<Registry> {
  const key = stepFiles.map((f) => `${f.path}\0${f.source}`).join('\0\0')
  if (cachedRegistry?.key === key) return cachedRegistry.registry
  const scanner = await stepDefScanner()
  const { registry } = buildWorkspaceIndex({ stepFiles, oathFiles: [], scanner })
  cachedRegistry = { key, registry }
  return registry
}

export type StaticExample = {
  readonly name: string
  readonly key: string
  // 1-based start line/column of the example in the markdown source. The
  // generated virtual module places the example's `test(...)` call at exactly
  // this position so runtime stack traces and editor AST discovery both land
  // on the right oath line without a source map.
  readonly line: number
  readonly col: number
}

export type DiscoverInput = {
  // The oath's workspace-relative POSIX path — its identity everywhere
  // (varar.lock, .varar/<oathPath>.json, doc.path). Planning must see the
  // same string the runtime does, so a relative reference resolves alike in
  // both (ADR 0016).
  readonly oathPath: string
  readonly source: string
  readonly stepFiles: ReadonlyArray<{ readonly path: string; readonly source: string }>
  // The project's reference topology (ADR 0016). Without it this plan would
  // disagree with the runtime's about which sections are standalone examples,
  // and the stale-transform guard would fire on every run.
  readonly workspace?: OathWorkspace
}

// Build-time twin of the runtime plan: statically scan the step sources
// (tree-sitter — no step code is executed) into a registry of expressions,
// then plan the oath against it. Matching depends only on expressions and
// parameter types, never on handlers, so the example list — names, order,
// spans — is the same one the runtime produces. Step defs the scanner cannot
// see (built dynamically at runtime) surface through the generated module's
// stale-transform guard instead of silently diverging.
export async function discoverStaticExamples(
  input: DiscoverInput,
): Promise<ReadonlyArray<StaticExample>> {
  const registry = await stepRegistry(input.stepFiles)
  const p = planOath(input.oathPath, input.source, registry, input.workspace ?? emptyWorkspace())
  return p.examples.map((ex) => ({
    name: ex.name,
    key: ex.key,
    line: ex.span.startLine,
    col: ex.span.startCol,
  }))
}
