import {
  type BaselineStore,
  type Drift,
  type ExampleResult,
  emptyWorkspace,
  executePlan,
  hashSource,
  type OathResults,
  parse,
  plan,
  reconcileDrift,
  type TestSink,
  toExampleFailures,
} from '@varar/core'
import { buildRegistry, contextFactory } from '@varar/varar/registry'

export type RunOutcome = {
  readonly results: OathResults
  readonly drifts: ReadonlyArray<Drift>
}

export type RunOathOptions = {
  readonly exampleIndex?: number
  // When present, drift is reconciled against this store (in-memory in the
  // browser). Omit to skip drift entirely.
  readonly baselineStore?: BaselineStore
  // Accept all current drift: re-record the baseline instead of reporting it.
  readonly update?: boolean
}

export async function runRegisteredOath(
  oathPath: string,
  varSource: string,
  options: RunOathOptions = {},
): Promise<RunOutcome> {
  const registry = buildRegistry()
  const doc = parse(oathPath, varSource)
  // The playground runs one oath on its own, so nothing references anything:
  // the empty workspace is the honest one (ADR 0016).
  const full = plan(doc, registry, emptyWorkspace())
  const { exampleIndex } = options
  const examples =
    exampleIndex == null ? full.examples : full.examples.filter((_, i) => i === exampleIndex)
  const toRun = { ...full, examples }

  const out: ExampleResult[] = new Array(examples.length)
  const pending: Promise<void>[] = []
  let i = 0
  const contexts = contextFactory()
  const sink: TestSink = {
    example(name, run) {
      const idx = i++
      // biome-ignore lint/style/noNonNullAssertion: example() is invoked once per examples entry, so idx is in range
      const ex = examples[idx]!
      const lines = [...new Set(ex.steps.map((s) => s.matchSpan.startLine))]
      pending.push(
        (async () => {
          try {
            await run()
            out[idx] = { name, status: 'passed', lines }
          } catch (err) {
            out[idx] = {
              name,
              status: 'failed',
              lines,
              ...toExampleFailures(err, oathPath, lines[0] ?? 0),
            }
          }
        })(),
      )
    },
  }

  executePlan(toRun, { sink, reporter: { diagnostic() {} }, ...contexts })
  await Promise.all(pending)
  const results: OathResults = {
    version: 3,
    oathPath: oathPath,
    sourceHash: hashSource(varSource),
    examples: out,
  }

  // Drift is reconciled against the FULL plan (never a single-example filter),
  // so running one example can't make the others look drifted.
  const drifts =
    options.baselineStore && exampleIndex == null
      ? await reconcileDrift({
          store: options.baselineStore,
          oathPath: oathPath,
          doc,
          plan: full,
          update: options.update,
        })
      : []

  return { results, drifts }
}
