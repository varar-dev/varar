# ADR 0021 — What a state factory acquires is released, the language's own way

- **Status:** Accepted
- **Date:** 2026-12-06
- **Deciders:** Aslak Hellesøy
- **Tags:** spec, state, execution, cross-language
- **Related:** [ADR 0020](0020-groups-filter-a-run.md) (running the same oaths
  at several levels is what makes this pressing)

## Context

A step file declares the state its examples start from: `steps(factory)` in
TypeScript, Python, Ruby, Kotlin and Dart, `Steps.state(factory)` in Java and
.NET. The factory runs once per example, lazily, the first time a step from
that file runs.

A factory can **acquire** something: start a server, open a browser page, open a
database connection. Nothing in Varar lets it **release** that. Varar has no
lifecycle hooks, on purpose, and the documented answer is the test framework's
own `afterEach`. But `afterEach` cannot see an example's state: the value is
created inside the run and never leaves it. So every project that holds a
resource in its state writes the same workaround:

```ts
const open = new Set<LibraryDriver>()

export async function openDriver() {
  const driver = await create()
  open.add(driver)          // remember it in module scope…
  return driver
}

export async function closeDrivers() {
  /* …so that afterEach can find it */
}
```

plus a setup file that calls `closeDrivers` from `afterEach`, plus the wiring of
that setup file into the framework's config. `examples/typescript-vitest-levels`
carries all three, and the how-to guide spends a whole section on them.

This was tolerable while a state was mostly plain data. It stops being tolerable
once the same oaths run at several levels, because then *every* slow level holds
a resource in the state: that is what a driver is.

The workaround also has real defects:

- It depends on the setup file and the step file sharing one module instance,
  which is a property of the test framework's module loading, not of Varar.
- It is a mutable module-level registry, in every project.
- It is different in every port, because every framework's hook and every
  language's module model is different. In the ports where steps are methods on
  a class (Java, .NET), there is no obvious module scope to put it in.
- A resource opened by a factory that then throws, or opened and never recorded,
  leaks silently.

## Decision

### 1. Release uses the language's own mechanism

Most of the languages Varar runs in already have a way to say "this value must
be released". Varar honours it instead of adding an API of its own. Only the
contract (sections 2 to 4) is Varar's; the spelling is the language's.

Languages split into two kinds, and each gets the mechanism that is safe in it.

**The protocol is on the type** (Java, Kotlin, C#, Rust). The state is a record,
data class or struct, and a stimulus returns another value of the *same type*.
So if the state type is closeable, every state is:

```java
record LibraryState(LibraryDriver library, Money fee) implements AutoCloseable {
  public void close() { library.close(); }
}
```

Varar closes the last state when the example ends. Nothing is registered and
there is nothing to forget.

**The protocol is on the value** (TypeScript, Python, Ruby, Dart, Go). The state
is an object literal, a dict or a map, and a stimulus may return a differently
built value. A protocol method on the state would survive some returns and not
others: in JavaScript, `{ ...state }` keeps a `Symbol.asyncDispose` written in
an object literal and drops one defined on a class. So here release is
registered **when the resource is acquired**, in the factory, and does not
depend on what later happens to the state:

```ts
const { stimulus, sensor } = steps(async ({ use }) => ({
  library: use(await openDriver()),
  fee: GBP(0),
}))
```

`use` is on the run context the factory receives (the same argument that
carries `group`, ADR 0020). It takes any value that implements the language's
disposal protocol, remembers it for this example, and returns it. In
JavaScript that is exactly `AsyncDisposableStack.use`, and a driver opts in by
implementing `Symbol.asyncDispose` or `Symbol.dispose`.

Neither mechanism is a general hook: release belongs to one step file's state,
and it cannot be registered from anywhere but that state's type or factory.

### 2. When release runs

- **Once per example, for each state that was created.** A step file whose
  steps did not run in an example never had its factory called, and has nothing
  to release.
- **After the last step, whatever happened.** It runs when the example passed,
  when a sensor mismatched, and when a step threw.
- **Type-level ports close the last state.** A stimulus replaces the state
  wholesale, so the value closed is the one the last stimulus returned.
- **Value-level ports release what was registered,** whatever the state has
  become since.
- **In reverse order:** resources in reverse order of registration, and step
  files in reverse order of creation when an example's steps come from several.
- **When the factory itself throws,** everything it registered before throwing
  is still released. In type-level ports there is no state to close, so a
  factory that acquires two things must release the first itself if the second
  fails.
- **Awaited** in the ports where handlers may be async.

### 3. Release can see that the example failed

A browser driver wants a screenshot when an example fails, and an HTTP driver
wants the server's log. The driver cannot work that out for itself: a sensor
mismatch is found by Varar *after* the driver has returned its value, so from
the driver's side every call succeeded.

The languages' own protocols take no argument (`close()`, `Dispose()`, `drop`,
`Symbol.asyncDispose`), so the outcome cannot arrive through them. It arrives
through the **run context** the factory already receives:

```ts
steps(async (run) => ({ page: run.use(await openPage(run)) }))

// in the driver
async [Symbol.asyncDispose]() {
  if (run.failure) await page.screenshot({ path: 'failure.png' })
  await page.close()
}
```

- `failure` is absent while the example runs, and when it passed.
- When the example failed, `failure` is set **before** any release runs, to
  what failed it: the thrown error, or the mismatch error for a sensor.
- It is the same context in both kinds of port. A Java state that wants the
  outcome keeps the context its factory was given and reads it in `close()`.
- It is read-only. Release cannot change the example's verdict by looking.

This is the one place user code sees an example's outcome. It is confined to
release, which keeps it to what it is for: capturing evidence.

### 4. A release error is reported in addition

A release that throws never replaces or hides what happened in the example.

- **The example failed, and release throws:** the example keeps its failure.
  The release error is reported as well.
- **The example passed, and release throws:** the example fails, and the
  release error is what it reports.
- **One failing release does not stop the others** from running. Every release
  error is reported.

In the run result (ADR 0014) an example gains `releaseFailures`: a list, absent
when empty, of entries shaped like `failure`. A release error has no step and
no source span, so its `line` is the example's first line. `failure` keeps its
meaning — what failed in the example's steps — and an example's `status` is
`failed` when it has a `failure` or any `releaseFailures`. This lands in the
same wire-format version as ADR 0020's changes.

Adapters report the extra errors with whatever the framework and language
offer for more than one error, the example's own failure first: suppressed
exceptions in Java and Kotlin (which is what try-with-resources does), an
`AggregateException` in .NET, an exception group in Python, an
`AggregateError` in JavaScript. Where a framework can show only one error, it
shows the example's failure and appends the release errors to its message.

### 5. The core port

Disposal is a side effect, so the core does not perform it. `executePlan`
already takes `createContext(stepFile)` as a port; it gains its counterpart,
`releaseContext(stepFile, state, failure)`, and calls it as section 2
describes, collecting what it throws. The shell supplies both from the
step-file registry, and puts `failure` on the run context before releasing.

### 6. Per port

| Port | Mechanism | What the author writes |
| --- | --- | --- |
| Java, Kotlin | type | the state implements `AutoCloseable` |
| C# | type | the state implements `IAsyncDisposable` or `IDisposable` |
| Rust | type | what the state holds implements `Drop`; the executor drops the state when the example ends, so there is nothing to add but the guarantee |
| TypeScript | value | `use(resource)` with `Symbol.asyncDispose` / `Symbol.dispose` |
| Python | value | the factory is a generator or async generator that `yield`s the state, as a pytest fixture does; what follows the `yield` is the release |
| Go | value | `use(closer)` with `io.Closer` |
| Ruby, Dart | value | `use(resource) { … }` with a release block: neither language has a disposal protocol |

Notes:

- **Rust has no async `Drop`.** A resource that needs async release must block
  in `drop`, as the port's stimulus handlers already block on async work.
- **TypeScript needs only the symbols**, not the `using` syntax or the
  `AsyncDisposableStack` global. Node 22, the oldest supported, has
  `Symbol.dispose` and `Symbol.asyncDispose` but no `AsyncDisposableStack`, so
  the runtime keeps its own list.
- **Python's generator form** needs no `use`: one factory can acquire several
  things with ordinary `with` blocks around the `yield`.

The exact spellings are settled per port when it is implemented. What is fixed
is the contract in sections 2 to 4.

### 7. The corpus that pins it

A new conformance bundle whose step file records each acquire and release,
with goldens for: an example that passes, one whose step throws, one whose
steps come from two step files (the order), one whose stimulus replaces the
state, one whose factory throws after acquiring, one whose release throws
after a pass and after a failure, and one whose release records the `failure`
it saw. `conformance/run-results/expected.json` gains an example with
`releaseFailures`. The step file records each acquire and
release; each port writes it in its own mechanism. `parity.json` gains a `release` capability.

## Consequences

- **The registry, the setup file and the config wiring go away** in every
  project that holds a resource in its state. The how-to guide loses a section,
  and `examples/typescript-vitest-levels` loses `closeDrivers` and
  `varar-setup.ts`: its drivers implement `Symbol.asyncDispose` and the factory
  says `use(await openDriver())`.
- **Ports differ in spelling, on purpose.** The docs show release per language,
  as they already do for the state itself.
- **"No lifecycle hooks" needs rewording, not retracting.** There are still no
  before/after hooks and nothing global, and the outcome is visible only to
  release. What
  exists is that a state which acquires can release. CLAUDE.md, the stimuli
  reference and `varar-for-cucumber-users` say so.
- **Per-run resources are still the framework's job.** Starting one server for
  the whole run, and resetting it between examples, stays in the framework's
  global setup. Release is per example.
- **Every port changes**: the registry, the executor and the adapters.
- **Nothing breaks.** A state that acquires nothing is unaffected.

## Alternatives considered

- **Keep `afterEach` and the registry.** The status quo. Rejected for the
  defects listed in the context: it is boilerplate in every project, different
  in every port, and silently leaky.
- **One Varar API in every port** (`steps(factory).dispose(fn)`, the first
  draft of this ADR). Uniform, but it ignores what the languages already
  provide: a Java author would write a `dispose` lambda next to a record that
  could simply be `AutoCloseable`. It also released nothing when a factory threw
  half-way.
- **The disposal protocol on the state in every port.** Right for the typed
  ports, and adopted there. Rejected for the others: whether release runs would
  depend on how each stimulus happened to build its return.
- **General `before`/`after` hooks** as in Cucumber. Rejected, for the original
  reason: they become a second place where test logic lives, out of sight of the
  oath. Release as defined here is narrower by construction.
- **The factory returns `[state, dispose]`.** It changes the factory's return
  type for everyone and reads badly in the typed ports. Python's generator
  form gets the same pairing without it.

## Decisions taken (2026-12-06)

1. **Release sees that the example failed,** through `failure` on the run
   context (section 3). The alternative, a driver that captures evidence when
   one of its own methods throws, misses every sensor mismatch.
2. **A release error is reported in addition** to a failed example's own
   failure, never instead of it (section 4).

## Implementation notes (2026-12-25, #200)

Where a port's spelling departs from the TypeScript shape, and why it stays.

- **Dart: the factory is a `Function?`.** Dart has neither overloads nor union
  types, so no one static type accepts both `() => C` and `(RunContext) => C`.
  `steps()` checks the parameters when it is called, which is when the step
  file loads, not while an example runs. Handlers are plain `Function`s in
  this port already.
- **Rust: `fail_release`.** A second panic while a thread unwinds aborts the
  process, so a state whose two fields both fail to drop cannot report the
  second with `panic!`. `fail_release` panics when it can and records
  otherwise. A plain `panic!` in `drop` remains a release error.
- **Rust: no `C: Default`.** A state that owns a server has no default; the
  factory must supply it.
- **Rust: every state is dropped when the example ends,** including the ones
  a stimulus replaced: per step file the last state first, then the replaced
  ones, newest first. Dropping a replaced state at once (the first
  implementation) released whatever only it held in the middle of the example,
  before `failure` was set. With a custom `release_context` port, that port
  receives the last state and the replaced ones are dropped after it.
- **Rust: the resource sits behind an `Rc` in the state.** Each step receives
  a clone of the state (`C: Clone`), and the clone is dropped when the step
  returns. A `Drop` on the state type itself would therefore run after every
  step; a `Drop` on something the state shares through `Rc` runs once.
- **.NET: a state that releases derives from `Value`.** Every state in this
  port is a `Value`; ADR 0021 adds nothing to that. A `Dispose` that releases
  several things throws an `AggregateException`, and each inner exception is
  one release failure — the same type section 4 names for reporting them.
- **Java, Kotlin: suppressed exceptions are release failures,** at any depth.
  A `close()` that uses try-with-resources reports its second error suppressed
  on its first, so the exception thrown and everything suppressed on it,
  recursively, are each reported.
- **Python: release errors are found along `__context__`.** Nested `with`
  blocks and `ExitStack` all exit when one raises, but only the last error
  leaves the generator, each earlier one chained as its `__context__`. The
  walk stops at `raise … from …` and at the example's own failure. Its cost:
  release code that translates an error inside an `except` without `from`
  reports both the original and the translation.
- **Python: `failure` is set when the generator resumes.** That is section 3
  as written: absent while the example runs, set before any release.
