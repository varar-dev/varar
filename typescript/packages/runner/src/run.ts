import {
  collectExamples,
  type Diagnostic,
  type DiagnosticLevels,
  type ExecutePorts,
  type ExecutionPlan,
  type OathWorkspace,
  type PlannedExample,
  parse,
  plan,
  type QueuedExample,
  type Registry,
  type Reporter,
} from '@varar/core'

export function examplesWithRuns(
  executionPlan: ExecutionPlan,
  // Creates each example's state, and releases what it acquired (ADR 0021).
  // `resolveImage` says where the workspace's images are (ADR 0023).
  contexts: Pick<ExecutePorts, 'createContext' | 'releaseContext' | 'resolveImage'>,
  reporter: Reporter,
): ReadonlyArray<{ readonly example: PlannedExample; readonly run: () => void | Promise<void> }> {
  const queued = collectExamples(executionPlan, { ...contexts, reporter })
  return executionPlan.examples.map((example, i) => ({
    example,
    run: (queued[i] as QueuedExample).run,
  }))
}

// Plan one oath. `workspace` carries every other oath in the project plus the
// sections a reference block consumes (ADR 0016) — it is required because an
// adapter that omitted it would run consumed sections as standalone examples,
// which is green and wrong. An adapter with no reference support yet passes
// emptyWorkspace(); one that discovers the project passes buildWorkspace(docs).
export function planOath(
  path: string,
  source: string,
  registry: Registry,
  workspace: OathWorkspace,
  // varar.config.json's `diagnostics`: the level of each configurable
  // diagnostic. An adapter passes what its config declares.
  levels: DiagnosticLevels = {},
): ExecutionPlan {
  return plan(parse(path, source), registry, workspace, levels)
}

export class RecordingReporter implements Reporter {
  readonly diagnostics: Diagnostic[] = []
  diagnostic(d: Diagnostic): void {
    this.diagnostics.push(d)
  }
}
