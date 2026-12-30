import { isCellMismatchError } from './cell-diff.ts'
import { artifactPath } from './comparator.ts'
import { readFailureAnchor, readFailureDocPath } from './failure-anchor.ts'
import { isReleaseError, readReleaseFailures } from './release.ts'
import type { CellFailure, ExampleResult, FailurePayload } from './result.ts'

// Recover the 1-based failing line from the `<oathPath>:line:col` frame
// executePlan injects (see execute.ts augmentStack). Internal — not exported
// from the package index.
function failingLine(stack: string, oathPath: string): number | undefined {
  const escaped = oathPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp(`${escaped}:(\\d+):\\d+`).exec(stack)
  return m ? Number(m[1]) : undefined
}

// A thrown step error → the ExampleResult.failure payload. Shared by every
// producer (the vitest worker wrapper and the browser runner) so failures are
// byte-identical. Called only on the failure path, so it always returns a
// payload.
export function toFailure(error: unknown, oathPath: string, fallbackLine: number): FailurePayload {
  const e = error as { message?: unknown; stack?: unknown }
  const stack = typeof e?.stack === 'string' ? e.stack : String(error)
  const message = e?.message != null ? String(e.message) : String(error)

  const cells: ReadonlyArray<CellFailure> | undefined = isCellMismatchError(error)
    ? error.cells
        .filter((c) => !c.ok)
        .map((c) => ({
          from: c.span.startOffset,
          to: c.span.endOffset,
          actual: c.actual,
          ...(c.artifacts && c.artifacts.length > 0
            ? {
                artifacts: c.artifacts.map((a) => ({
                  role: a.role,
                  mediaType: a.mediaType,
                  path: artifactPath(oathPath, c.span, a),
                })),
              }
            : {}),
        }))
    : undefined

  // executePlan attached the anchor when it caught the error, so this is the
  // failing step's span (or the first mismatched cell's). Absent only when the
  // error never passed through a step — then `line` is all a renderer gets.
  const anchor = readFailureAnchor(error)

  // The failing step may have been spliced in from another oath (ADR 0016). Its
  // line lives in THAT document's stack frame, and every offset in this payload
  // is relative to it.
  const docPath = readFailureDocPath(error)

  return {
    line: failingLine(stack, docPath ?? oathPath) ?? fallbackLine,
    message,
    stack,
    ...(cells && cells.length > 0 ? { cells } : {}),
    ...(anchor ? { anchor: { from: anchor.startOffset, to: anchor.endOffset } } : {}),
    ...(docPath !== undefined ? { docPath } : {}),
  }
}

// The files a failure's artifacts are to be written to (ADR 0023): the paths
// `toFailure` names in the payload, with the bytes that go there. The shell
// writes them; nothing here does.
export function failureArtifacts(
  error: unknown,
  oathPath: string,
): ReadonlyArray<{ readonly path: string; readonly bytes: Uint8Array }> {
  if (!isCellMismatchError(error)) return []
  return error.cells.flatMap((c) =>
    (c.artifacts ?? []).map((a) => ({ path: artifactPath(oathPath, c.span, a), bytes: a.bytes })),
  )
}

// What an example that threw reports in its run result: `failure` for what
// failed in its steps, `releaseFailures` for what failed while releasing its
// state (ADR 0021). An example whose steps passed and whose release threw has
// only `releaseFailures`. A release error has no step, so its `line` is the
// example's first line.
export function toExampleFailures(
  error: unknown,
  oathPath: string,
  firstLine: number,
): Pick<ExampleResult, 'failure' | 'releaseFailures'> {
  const released = readReleaseFailures(error).map((e) => releaseFailure(e, firstLine))
  return {
    ...(isReleaseError(error) ? {} : { failure: toFailure(error, oathPath, firstLine) }),
    ...(released.length > 0 ? { releaseFailures: released } : {}),
  }
}

function releaseFailure(error: unknown, line: number): FailurePayload {
  const e = error as { message?: unknown; stack?: unknown }
  return {
    line,
    message: e?.message != null ? String(e.message) : String(error),
    stack: typeof e?.stack === 'string' ? e.stack : String(error),
  }
}
