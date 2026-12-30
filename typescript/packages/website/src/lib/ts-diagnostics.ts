// This package pins typescript 6 while the rest of the workspace is on 7 (see
// the version in package.json). TypeScript 7 is the native Go compiler: its
// only programmatic API spawns the tsgo binary and talks to it over a pipe, so
// there is no in-process `createLanguageService` and nothing that runs in a
// browser. Microsoft has committed to a WASM build for the playground and
// vscode.dev but published none (microsoft/typescript-go#3478, #4633), and the
// official TypeScript Playground and Monaco are themselves still on the
// JavaScript compiler. Until a browser-instantiable tsgo exists, in-editor
// type-checking here stays on 6 — the last JS-implemented release.
import ts from 'typescript'

// Bundled TypeScript lib .d.ts files, keyed by basename (e.g. "lib.es2020.d.ts").
// Vite/Vitest resolve this glob at build/test time; no CDN. (Another thing the
// 6 pin buys: TypeScript 7 moved these out of the `typescript` package into the
// per-platform binary packages, where this glob would find nothing.)
const libModules = import.meta.glob('/node_modules/typescript/lib/lib.*.d.ts', {
  query: '?raw',
  eager: true,
  import: 'default',
}) as Record<string, string>
const LIB = new Map<string, string>()
for (const [p, text] of Object.entries(libModules)) {
  const base = p.split('/').pop()
  if (base) LIB.set(base, text)
}

// The REAL `@varar/varar` typings: the package's exports point at its
// TypeScript source (`./src/index.ts`), so the editor type-checks against the
// same files authors install — no hand-maintained ambient copy to drift when
// the API changes. `internal.ts`'s own imports from @varar/core stay
// unresolved in here; that only degrades types INSIDE internal.ts (whose
// diagnostics are never requested) — steps's public type closure is
// self-contained.
import varIndexSource from '../../../varar/src/index.ts?raw'
import varInternalSource from '../../../varar/src/internal.ts?raw'

const VAR_PACKAGE_DIR = '/varar'
const VAR_ENTRY = `${VAR_PACKAGE_DIR}/index.ts`
const VAR_SOURCES: ReadonlyArray<readonly [string, string]> = [
  [VAR_ENTRY, varIndexSource],
  [`${VAR_PACKAGE_DIR}/internal.ts`, varInternalSource],
]

const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2020,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  // index.ts imports './internal.ts' with its extension, as the whole
  // workspace does (Node runs the sources natively).
  allowImportingTsExtensions: true,
  baseUrl: '/',
  paths: { '@varar/varar': [VAR_ENTRY] },
  noEmit: true,
  strict: false,
  skipLibCheck: true,
}

export type LspDiagnostic = {
  range: { start: { line: number; character: number }; end: { line: number; character: number } }
  message: string
  // The language server protocol's numbers: error, warning, information.
  severity: 1 | 2 | 3
}

export function createTsDiagnostics() {
  const docs = new Map<string, { text: string; version: number }>()
  for (const [path, text] of VAR_SOURCES) docs.set(path, { text, version: 0 })

  const base = (f: string) => f.split('/').pop() ?? f

  const host: ts.LanguageServiceHost = {
    getScriptFileNames: () => [...docs.keys()],
    getScriptVersion: (f) => String(docs.get(f)?.version ?? 0),
    getScriptSnapshot: (f) => {
      const d = docs.get(f)
      if (d) return ts.ScriptSnapshot.fromString(d.text)
      const lib = LIB.get(base(f))
      return lib ? ts.ScriptSnapshot.fromString(lib) : undefined
    },
    getCurrentDirectory: () => '/',
    getCompilationSettings: () => OPTIONS,
    getDefaultLibFileName: () => 'lib.es2020.d.ts',
    fileExists: (f) => docs.has(f) || LIB.has(base(f)),
    readFile: (f) => docs.get(f)?.text ?? LIB.get(base(f)),
    readDirectory: () => [],
    directoryExists: () => true,
    getDirectories: () => [],
  }

  const service = ts.createLanguageService(host, ts.createDocumentRegistry())

  function updateDoc(path: string, text: string): void {
    const prev = docs.get(path)
    docs.set(path, { text, version: (prev?.version ?? 0) + 1 })
  }

  function diagnostics(path: string): LspDiagnostic[] {
    const raw = [...service.getSyntacticDiagnostics(path), ...service.getSemanticDiagnostics(path)]
    const sf = service.getProgram()?.getSourceFile(path)
    return raw.map((d) => {
      const start = d.start ?? 0
      const s = sf?.getLineAndCharacterOfPosition(start) ?? { line: 0, character: 0 }
      const e = sf?.getLineAndCharacterOfPosition(start + (d.length ?? 0)) ?? s
      return {
        range: {
          start: { line: s.line, character: s.character },
          end: { line: e.line, character: e.character },
        },
        message: ts.flattenDiagnosticMessageText(d.messageText, '\n'),
        severity:
          d.category === ts.DiagnosticCategory.Error
            ? 1
            : d.category === ts.DiagnosticCategory.Warning
              ? 2
              : 3,
      }
    })
  }

  return { updateDoc, diagnostics }
}
