// What a state factory receives: the run context of one example (ADR 0021).
//
// A factory that acquires something — a server, a browser page, a database
// connection — hands it to `use`, which remembers it for this example and
// returns it. When the example ends, whatever happened, Varar releases what was
// used, last first, through the language's own disposal protocol:
// `Symbol.asyncDispose` or `Symbol.dispose`. Release is registered when the
// resource is acquired, so it does not depend on what later stimuli make of the
// state.

// A value `use` can release: anything implementing JavaScript's disposal
// protocol, sync or async.
export type Releasable =
  | { [Symbol.asyncDispose](): PromiseLike<void> }
  | { [Symbol.dispose](): void }

export interface RunContext {
  // Remember `resource` for release when the example ends, and return it.
  use<T extends Releasable>(resource: T): T
  // What failed the example — the thrown error, or the mismatch error for a
  // sensor. Absent while the example runs and when it passed; set before any
  // release runs, so a release can capture evidence (a screenshot, a server
  // log). Read-only: looking cannot change the verdict.
  readonly failure?: unknown
  // The group picked for this run with `VARAR_GROUP` (ADR 0020), or absent
  // when none was: every example runs. One switch can then drive both which
  // examples run and which driver the state is assembled from.
  readonly group?: string
}

// The shell's side of one example's run context for one step file.
export class ExampleRun {
  readonly #resources: Releasable[] = []
  #failure: unknown
  #released = false
  readonly context: RunContext

  constructor(group?: string) {
    const self = this
    this.context = Object.freeze({
      ...(group !== undefined ? { group } : {}),
      use<T extends Releasable>(resource: T): T {
        if (self.#released) {
          throw new Error("use() was called after the example's state was released")
        }
        if (!isReleasable(resource)) {
          throw new TypeError(
            'use() takes a value that implements [Symbol.asyncDispose]() or [Symbol.dispose](), ' +
              `got ${describe(resource)}`,
          )
        }
        self.#resources.push(resource)
        return resource
      },
      get failure(): unknown {
        return self.#failure
      },
    })
  }

  // Release everything `use` was given, last first. One release that throws
  // does not stop the others; every error is returned.
  async release(failure: unknown): Promise<ReadonlyArray<unknown>> {
    this.#failure = failure
    this.#released = true
    const errors: unknown[] = []
    for (const resource of this.#resources.reverse()) {
      try {
        if (Symbol.asyncDispose in resource) await resource[Symbol.asyncDispose]()
        else resource[Symbol.dispose]()
      } catch (err) {
        errors.push(err)
      }
    }
    this.#resources.length = 0
    return errors
  }
}

function isReleasable(v: unknown): v is Releasable {
  if ((typeof v !== 'object' && typeof v !== 'function') || v === null) return false
  const r = v as Record<symbol, unknown>
  return typeof r[Symbol.asyncDispose] === 'function' || typeof r[Symbol.dispose] === 'function'
}

function describe(v: unknown): string {
  if (v === null) return 'null'
  if (typeof v === 'object') return v.constructor?.name ? `a ${v.constructor.name}` : 'an object'
  return typeof v
}
