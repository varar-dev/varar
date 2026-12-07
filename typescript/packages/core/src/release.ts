// Errors raised while releasing an example's state (ADR 0021). A release error
// is reported IN ADDITION to what happened in the example, never instead of it:
//
// - the example failed: its failure is thrown as before, carrying the release
//   errors beside it (attachReleaseFailures / readReleaseFailures);
// - the example passed: a ReleaseError is thrown, holding every release error.
//   It has no step and no source span — the example's steps all passed.

export class ReleaseError extends Error {
  readonly errors: ReadonlyArray<unknown>
  constructor(errors: ReadonlyArray<unknown>) {
    super(
      errors.length === 1
        ? `releasing the example's state failed: ${messageOf(errors[0])}`
        : `releasing the example's state failed ${errors.length} times:\n${errors
            .map((e) => `  - ${messageOf(e)}`)
            .join('\n')}`,
    )
    this.name = 'ReleaseError'
    this.errors = errors
  }
}

export function isReleaseError(e: unknown): e is ReleaseError {
  return e instanceof ReleaseError
}

// Travels on the example's own failure, like the failure anchor: a global
// symbol, non-enumerable, so two copies of the core in one process agree and
// the error prints as it did.
const RELEASE_FAILURES = Symbol.for('varar.releaseFailures')

export function attachReleaseFailures(error: unknown, errors: ReadonlyArray<unknown>): void {
  if (typeof error !== 'object' || error === null) return
  Object.defineProperty(error, RELEASE_FAILURES, {
    value: errors,
    enumerable: false,
    configurable: true,
  })
}

// The release errors an example reported: those riding on its failure, or the
// ones a ReleaseError holds when the example itself passed. Empty when release
// raised nothing.
export function readReleaseFailures(error: unknown): ReadonlyArray<unknown> {
  if (isReleaseError(error)) return error.errors
  if (typeof error !== 'object' || error === null) return []
  return (error as Record<symbol, ReadonlyArray<unknown> | undefined>)[RELEASE_FAILURES] ?? []
}

export function messageOf(error: unknown): string {
  const m = (error as { message?: unknown } | null)?.message
  return m != null ? String(m) : String(error)
}
