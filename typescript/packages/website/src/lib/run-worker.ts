import * as varCore from '@varar/core'
import { type Drift, hashSource, type OathResults } from '@varar/core'
import * as varRuntime from '@varar/varar'
import { _resetBuilder } from '@varar/varar/registry'
// typescript 6, not the workspace's 7 — `transpileModule` runs in-process in
// the browser and TypeScript 7 has no such API. See ts-diagnostics.ts.
import ts from 'typescript'
import { createMemoryBaselineStore } from './memory-baseline-store.ts'
import { resolveRelative } from './module-resolution.ts'
import { runRegisteredOath } from './run-oath.ts'

type RunInput = {
  oathPath: string
  varSource: string
  stepFiles: ReadonlyArray<{ path: string; source: string }>
  exampleIndex?: number
  update?: boolean
}

// One baseline store for the whole page (all oaths keyed inside varar.lock),
// living as long as the worker. Drift is measured against it across edits.
const baselineStore = createMemoryBaselineStore()
// Mirrors run-client.ts's WorkerRequest/WorkerResponse — the requestId lets
// the client (a single worker shared by every editor group on the page)
// match each response back to the call that made it, since runs from
// different groups can be in flight concurrently.
type WorkerRequest = RunInput & { requestId: number }

type SourceFile = { readonly path: string; readonly source: string }

// A tiny CommonJS loader over the in-editor files. Bare specifiers map to the
// bundled runtime; relative specifiers resolve against the other provided
// files, so a steps file can `import { score } from './yahtzee'` and get the
// live contents of the yahtzee.ts editor tab.
function createModuleLoader(files: ReadonlyArray<SourceFile>) {
  const byPath = new Map(files.map((f) => [f.path, f]))
  const cache = new Map<string, Record<string, unknown>>()

  const resolve = (specifier: string, fromPath: string): SourceFile | undefined => {
    const path = resolveRelative(specifier, fromPath, byPath.keys())
    return path === undefined ? undefined : byPath.get(path)
  }

  const load = (file: SourceFile): Record<string, unknown> => {
    const cached = cache.get(file.path)
    if (cached) return cached
    const js = ts.transpileModule(file.source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
      fileName: file.path,
    }).outputText
    const require = (oath: string): unknown => {
      if (oath === '@varar/varar' || oath === '@varar/vitest') return varRuntime
      if (oath === '@varar/core') return varCore
      if (oath.startsWith('.')) {
        const target = resolve(oath, file.path)
        if (target) return load(target)
      }
      throw new Error(
        `Cannot import "${oath}" in the browser runner — import steps() from "@varar/varar", or add the imported file to this editor.`,
      )
    }
    const mod = { exports: {} as Record<string, unknown> }
    // Registered before execution so import cycles see the partial exports
    // instead of recursing forever.
    cache.set(file.path, mod.exports)
    // `//# sourceURL` makes @varar/varar's stack-based callerLocation see the real path.
    new Function('require', 'exports', 'module', `${js}\n//# sourceURL=${file.path}`)(
      require,
      mod.exports,
      mod,
    )
    // A module may reassign module.exports wholesale; re-register the final value.
    cache.set(file.path, mod.exports)
    return mod.exports
  }

  return { load }
}

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const { requestId, ...input } = e.data
  let results: OathResults
  let drifts: ReadonlyArray<Drift> = []
  let errors = 0
  try {
    _resetBuilder()
    const loader = createModuleLoader(input.stepFiles)
    // Only .steps.ts files run eagerly (they register steps as a side effect);
    // plain .ts library files load lazily when a steps file imports them.
    for (const f of input.stepFiles) if (f.path.endsWith('.steps.ts')) loader.load(f)
    const outcome = await runRegisteredOath(input.oathPath, input.varSource, {
      exampleIndex: input.exampleIndex,
      baselineStore,
      update: input.update,
    })
    results = outcome.results
    drifts = outcome.drifts
    errors = outcome.errors.length
  } catch (err) {
    const e2 = err as Error
    results = {
      version: 3,
      oathPath: input.oathPath,
      sourceHash: hashSource(input.varSource),
      examples: [
        {
          name: 'run error',
          status: 'failed',
          lines: [1],
          failure: {
            line: 1,
            message: e2?.message ?? String(err),
            stack: e2?.stack ?? String(err),
          },
        },
      ],
    }
  }
  ;(self as unknown as Worker).postMessage({ requestId, results, drifts, errors })
}
