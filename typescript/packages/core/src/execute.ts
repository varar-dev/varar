import { CellMismatchError, compareRow, compareTable, ReturnShapeError } from './cell-diff.ts'
import { ComparatorError, compareImage, type ImageReference } from './comparator.ts'
import { compareDocString } from './doc-string-diff.ts'
import { attachFailureAnchor, attachFailureDocPath, failureAnchor } from './failure-anchor.ts'
import { compareParams } from './param-diff.ts'
import type { ExecutionPlan, PlannedImage, PlannedStep } from './plan.ts'
import type { Reporter, TestSink } from './ports.ts'
import { attachReleaseFailures, ReleaseError } from './release.ts'

export class UnexpectedPassError extends Error {
  constructor(message = 'expected the example to fail, but it passed') {
    super(message)
    this.name = 'UnexpectedPassError'
  }
}
export function isUnexpectedPassError(e: unknown): e is UnexpectedPassError {
  return e instanceof UnexpectedPassError
}

export type StepObservation = {
  readonly exampleName: string
  readonly exampleIndex: number // 0-based index within plan.examples
  readonly ordinal: number // 1-based index within the example
  readonly stepFile: string // step.stepDef.expressionSourceFile (raw)
  readonly outcome: 'pass' | 'fail'
  readonly error?: unknown // the augmented error on failure
}
export interface ExecutionObserver {
  step(o: StepObservation): void
}

export type ExecutePorts = {
  readonly sink: TestSink
  readonly reporter: Reporter
  // Per-stepfile context factory. The runtime calls this once per
  // (example, stepfile) pair on demand — successive steps from the same
  // stepfile share the same context object, steps in different stepfiles
  // each get their own. Defaults to `() => ({})` when omitted.
  //
  // `scope` is a fresh, opaque object per example run, handed to both
  // `createContext` and `releaseContext`, so a shell that remembers what a
  // factory acquired (ADR 0021) can tell one example's resources from
  // another's even when examples run concurrently.
  readonly createContext?: (stepFile: string, scope: ExampleScope) => unknown | Promise<unknown>
  // The counterpart of `createContext` (ADR 0021): release what the state of
  // `stepFile` acquired. Called once per example for every step file whose
  // factory was called — also when that factory threw, with `state` undefined —
  // after the last step, whatever happened, in reverse order of creation.
  // `failure` is what failed the example (undefined when it passed): the error
  // the example will report, decided before any release runs. A release reports
  // its errors by returning them (so every resource is released even when one
  // fails) or by throwing; either way they are reported IN ADDITION to the
  // example's own failure, never instead of it.
  readonly releaseContext?: (
    stepFile: string,
    state: unknown,
    failure: unknown,
    scope: ExampleScope,
  ) => ReadonlyArray<unknown> | undefined | Promise<ReadonlyArray<unknown> | undefined>
  // Where an image block's file is, for the project's comparator to open (ADR
  // 0023) — a shell on a filesystem answers an absolute path. The core knows
  // the path only relative to the workspace root, and not where that is.
  // Defaults to the path itself.
  readonly resolveImage?: (path: string) => string
  // Optional per-step observer for instrumentation (conformance trace mode).
  // Called once per executed step; steps after a failure are not observed.
  readonly observer?: ExecutionObserver
}

// Identifies one run of one example to the context ports. Opaque: the core
// never reads it, and a shell uses it only as a key.
export type ExampleScope = object

export type QueuedExample = { readonly name: string; readonly run: () => void | Promise<void> }

// Run a plan only to collect its examples into an ordered queue, leaving the
// caller to invoke (and time/observe) each `run()` itself. Wires the `sink` for
// you; forward `reporter` (and optionally `createContext`/`observer`) as needed.
export function collectExamples(
  plan: ExecutionPlan,
  ports: Omit<ExecutePorts, 'sink'>,
): QueuedExample[] {
  const queue: QueuedExample[] = []
  executePlan(plan, {
    ...ports,
    sink: { example: (name, run) => queue.push({ name, run }) },
  })
  return queue
}

export function executePlan(plan: ExecutionPlan, ports: ExecutePorts): void {
  for (const d of plan.diagnostics) ports.reporter.diagnostic(d)
  const createContext = ports.createContext ?? (() => ({}))
  const releaseContext = ports.releaseContext
  const path = plan.doc.path
  plan.examples.forEach((ex, exampleIndex) => {
    ports.sink.example(
      ex.name,
      async () => {
        // Cache one state value per stepfile within this example. Lazy creation
        // keeps the cost zero for stepfiles whose steps don't run.
        const stateByFile = new Map<string, unknown>()
        // The step files whose factory was called, in order — including one
        // whose factory threw, which may still have acquired something.
        const created: string[] = []
        const scope: ExampleScope = {}
        let lastReturn: unknown
        let thrown: unknown
        for (let i = 0; i < ex.steps.length; i++) {
          const step = ex.steps[i] as PlannedStep
          const file = step.stepDef.expressionSourceFile
          let state = stateByFile.get(file)
          // A trailing data table, doc string or image is passed as the LAST
          // handler argument, after whatever the cucumber expression captured.
          // Tables arrive as a plain `string[][]` (header row first); doc
          // strings as a plain string; images as an ImageReference (ADR 0023).
          const extra: unknown[] = []
          if (step.dataTable) {
            extra.push([
              step.dataTable.header.cells,
              ...step.dataTable.rows.map((r) => r.cells),
            ] as ReadonlyArray<ReadonlyArray<string>>)
          } else if (step.docString) {
            extra.push(step.docString.content)
          }
          try {
            let image: ImageReference | undefined
            if (step.image) {
              // Inside the try: an image whose media type cannot be told fails
              // the step it is attached to.
              image = imageReference(step.image, ports.resolveImage)
              extra.push(image)
            }
            // A factory that throws fails the step that needed its state.
            if (!created.includes(file)) {
              created.push(file)
              state = await createContext(file, scope)
              stateByFile.set(file, state)
            }
            const returned = await step.stepDef.handler(state, ...step.args, ...extra)
            lastReturn = returned
            // Dispatch on the step's role. `stimulus` replaces state with what it
            // returns (or no-op when it returns nothing); `sensor` compares its
            // return against the Markdown; an unknown kind is a wiring bug.
            const kind = step.stepDef.kind
            if (kind === 'stimulus') {
              // A stimulus REPLACES state: the returned object IS the next state
              // (threaded to later steps in this stepfile). There is no merge — a
              // return with fewer keys shrinks the state. Returning nothing leaves
              // state unchanged. Any non-object return is a contract violation.
              //
              // The state is the author's own value, handed back untouched: we do
              // not freeze it. Whether it is immutable is the author's call, made
              // in their own state type.
              if (returned !== undefined && returned !== null) {
                if (typeof returned !== 'object') {
                  throw new ReturnShapeError(
                    'a stimulus must return the complete next state, or nothing to leave it unchanged',
                  )
                }
                state = returned
                stateByFile.set(file, state)
              }
            } else if (kind === 'sensor') {
              // Header-bound rows are compared after the loop via ex.rowChecks;
              // skip the slot contract for them (they return a row object).
              if (!ex.rowChecks) {
                // A sensor's comparison slots are its expression parameters
                // followed by the trailing data table, doc string or image, if any.
                // Zero slots: nothing to compare against — a returned value
                // is a mistake (throw to fail, return nothing to pass).
                // One slot: the return IS that slot's value (never a tuple,
                // so a parameter type transforming to an array is compared
                // as-is). Two or more: a positional array, one per slot.
                //
                // With one or more slots the return is REQUIRED. Returning
                // nothing used to skip the comparison silently, so a typo in a
                // property access turned an assertion into a no-op and the
                // document kept claiming something nobody checked. Assert by
                // throwing if you don't want the core's comparison.
                const slotCount = step.args.length + extra.length
                if (slotCount === 0) {
                  if (returned !== undefined) {
                    throw new ReturnShapeError(
                      'this sensor has no parameters, data table or doc string — nothing to compare a return value against (throw to fail, return nothing to pass)',
                    )
                  }
                } else if (returned === undefined) {
                  throw new ReturnShapeError(
                    `a sensor with ${slotCount} slot(s) must return one value per slot, got nothing`,
                  )
                } else {
                  let slots: ReadonlyArray<unknown>
                  if (slotCount === 1) {
                    slots = [returned]
                  } else {
                    if (!Array.isArray(returned)) {
                      throw new ReturnShapeError(
                        `a sensor with ${slotCount} slots must return an array of ${slotCount} values, got ${typeof returned}`,
                      )
                    }
                    if (returned.length !== slotCount) {
                      throw new ReturnShapeError(
                        `sensor return must have ${slotCount} element(s), got ${returned.length}`,
                      )
                    }
                    slots = returned
                  }
                  // Inline parameters: slots[0..args.length) vs captured args.
                  const inlineReturned = slots.slice(0, step.args.length)
                  // The text each parameter matched, sliced at plan time from
                  // the document the step was written in — which, for a step
                  // spliced in by a reference block, is not `plan.doc`.
                  const paramDiffs = compareParams(
                    inlineReturned,
                    step.args,
                    step.paramSpans,
                    step.paramTexts,
                    step.formats,
                  ).filter((d) => !d.ok)
                  if (paramDiffs.length > 0) throw new CellMismatchError(paramDiffs)
                  // Trailing table / doc string occupies the last slot.
                  if (step.dataTable) {
                    const bad = compareTable(slots[step.args.length], step.dataTable).filter(
                      (d) => !d.ok,
                    )
                    if (bad.length > 0) throw new CellMismatchError(bad)
                  } else if (step.docString) {
                    const diff = compareDocString(
                      slots[step.args.length],
                      step.docString.content,
                      step.docString.span,
                    )
                    if (diff) throw new CellMismatchError([diff])
                  } else if (step.image && image) {
                    // The project's comparator decides (ADR 0023); the core
                    // only knows which one to ask and where the image is.
                    const diff = await compareImage(
                      slots[step.args.length],
                      image,
                      step.image.span,
                      step.image.comparator,
                    )
                    if (diff) throw new CellMismatchError([diff])
                  }
                }
              }
            } else {
              throw new ReturnShapeError(`unknown step kind: ${String(kind)}`)
            }
          } catch (err) {
            const augmented = augmentStack(err, step, path)
            ports.observer?.step({
              exampleName: ex.name,
              exampleIndex,
              ordinal: i + 1,
              stepFile: file,
              outcome: 'fail',
              error: augmented,
            })
            thrown = augmented
            break
          }
          ports.observer?.step({
            exampleName: ex.name,
            exampleIndex,
            ordinal: i + 1,
            stepFile: file,
            outcome: 'pass',
          })
        }
        if (thrown === undefined && ex.rowChecks && ex.rowChecks.length > 0) {
          // Like a slotted sensor, a header-bound row step must answer the row
          // it is bound to: no return means nothing was compared, which would
          // pass while checking none of the row's cells.
          const rowError =
            lastReturn === undefined
              ? new ReturnShapeError(
                  'a header-bound row step must return a row object with one value per bound cell, got nothing',
                )
              : undefined
          const bad = compareRow(lastReturn, ex.rowChecks).filter((d) => !d.ok)
          if (rowError || bad.length > 0) {
            const lastStep = ex.steps[ex.steps.length - 1] as PlannedStep
            const augmented = augmentStack(rowError ?? new CellMismatchError(bad), lastStep, path)
            ports.observer?.step({
              exampleName: ex.name,
              exampleIndex,
              ordinal: ex.steps.length,
              stepFile: lastStep.stepDef.expressionSourceFile,
              outcome: 'fail',
              error: augmented,
            })
            thrown = augmented
          }
        }
        // The example's verdict, decided before release: what it will report.
        let failed = false
        let failure: unknown
        if (ex.expectedOutcome === 'fail') {
          if (thrown === undefined) {
            const lastStep = ex.steps[ex.steps.length - 1]
            const e = new UnexpectedPassError()
            failed = true
            failure = lastStep ? augmentStack(e, lastStep, path) : e
          } else if (ex.expectedErrorMessage) {
            const msg = thrown instanceof Error ? thrown.message : String(thrown)
            if (!msg.includes(ex.expectedErrorMessage)) {
              failed = true
              failure = thrown
            }
          }
        } else if (thrown !== undefined) {
          failed = true
          failure = thrown
        }
        // Release every state that was created, last first (ADR 0021). One
        // release that fails does not stop the others.
        const releaseErrors: unknown[] = []
        if (releaseContext) {
          for (const file of [...created].reverse()) {
            try {
              const errors = await releaseContext(
                file,
                stateByFile.get(file),
                failed ? failure : undefined,
                scope,
              )
              if (errors) releaseErrors.push(...errors)
            } catch (err) {
              releaseErrors.push(err)
            }
          }
        }
        if (failed) {
          if (releaseErrors.length > 0) attachReleaseFailures(failure, releaseErrors)
          throw failure
        }
        if (releaseErrors.length > 0) throw new ReleaseError(releaseErrors)
      },
      { lines: [...new Set(ex.steps.map((s) => s.matchSpan.startLine))] },
    )
  })
}

function imageReference(
  image: PlannedImage,
  resolve: ExecutePorts['resolveImage'],
): ImageReference {
  if (image.path === undefined) {
    throw new ComparatorError(
      `${image.target} is not a file beside the oath: an image block's target must be a relative path, such as ./images/${image.target.slice(image.target.lastIndexOf('/') + 1) || 'welcome.png'}`,
    )
  }
  if (image.path === '..' || image.path.startsWith('../')) {
    throw new ComparatorError(
      `${image.target} is outside the project: an image block's target must be a file beside varar.config.json or below it`,
    )
  }
  if (image.mediaType === undefined) {
    throw new ComparatorError(`cannot tell the media type of ${image.target} from its extension`)
  }
  return {
    target: image.target,
    path: resolve ? resolve(image.path) : image.path,
    mediaType: image.mediaType,
    alt: image.alt,
    ...(image.title !== undefined ? { title: image.title } : {}),
  }
}

// Inject a synthetic V8 stack frame pointing at the matched step text's
// location in the source .md. Terminals (vitest, iTerm, VSCode) recognize
// the `file:line:col` pattern and make it cmd-clickable. The frame sits
// directly BELOW the handler's `.ts` frame — conceptually the markdown calls
// into the handler, so the handler is the callee (top) and the markdown is
// the caller (one level out). Vitest's reporter auto-renders the code snippet
// for the topmost frame, so the `.ts` source stays as the main error location
// and the .md becomes a clickable link directly under it.
function augmentStack(err: unknown, step: PlannedStep, oathPath: string): unknown {
  // Editors resolve the failure's location from the frame below (the VS Code
  // vitest extension underlines the word at line:col); failureAnchor decides
  // where it points, and the conformance trace pins that same rule across
  // ports. The stack frame can only carry the anchor's START, so the anchor
  // rides along on the error as well — that's what lets a renderer underline
  // the failing step rather than its whole line.
  const anchor = failureAnchor(err, step.matchSpan)
  attachFailureAnchor(err, anchor)
  // A step spliced in by a reference block has spans in the document it was
  // WRITTEN in, so both the stack frame and the payload must name that file —
  // otherwise the frame points an editor at the running oath's line N, which is
  // some other sentence entirely.
  if (step.docPath !== undefined) attachFailureDocPath(err, step.docPath)
  const sourcePath = step.docPath ?? oathPath
  if (!(err instanceof Error) || typeof err.stack !== 'string') return err
  const label = step.text.length > 60 ? `${step.text.slice(0, 60)}…` : step.text
  const frame = `    at ${label} (${sourcePath}:${anchor.startLine}:${anchor.startCol})`
  const lines = err.stack.split('\n')
  // Find the first existing stack frame (the handler's `.ts` line) and insert
  // immediately after it. If the error has no frames, fall back to position 1.
  let insertAt = 1
  for (let i = 1; i < lines.length; i++) {
    if (/^\s+at\s/.test(lines[i] ?? '')) {
      insertAt = i + 1
      break
    }
  }
  lines.splice(insertAt, 0, frame)
  err.stack = lines.join('\n')
  return err
}
