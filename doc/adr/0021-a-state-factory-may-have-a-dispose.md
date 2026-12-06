# ADR 0021 — A state factory may have a dispose

- **Status:** Proposed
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

### 1. A factory may be paired with a dispose function

`dispose` is declared with the factory, and receives the example's state:

```ts
const { stimulus, sensor } = steps(async () => ({
  library: await openDriver(),
  fee: GBP(0),
})).dispose((state) => state.library.close())
```

It is optional. A step file without one behaves exactly as today.

It is the release half of the acquire that the factory already is. It is not a
general hook: it has no access to the example's outcome, there is one per step
file, and it cannot be registered from anywhere else.

### 2. When it runs

- **Once per example, for each state that was created.** A step file whose
  steps did not run in an example never had its factory called, and its dispose
  is not called either.
- **After the last step, whatever happened.** It runs when the example passed,
  when a sensor mismatched, and when a step threw.
- **With the last state.** A stimulus replaces the state wholesale, so dispose
  receives the value the last stimulus returned, not the one the factory
  returned. A stimulus that drops a resource from the state has taken on the
  job of releasing it.
- **In reverse order of creation,** when an example's steps come from several
  step files.
- **Not when the factory itself threw.** There is no state to hand it. A factory
  that acquires two things must release the first itself if the second fails.
- **Awaited** in the ports where handlers may be async.

### 3. When it fails

- An example that passed and whose dispose throws **fails**, with the dispose
  error.
- An example that already failed keeps its original failure. The dispose error
  is reported with it, not instead of it.
- A failing dispose does not stop the other step files' disposes from running.

A dispose error has no step and no source span. In the run result (ADR 0014) it
is a failure whose `line` is the example's first line.

### 4. The core port

Disposal is a side effect, so the core does not perform it. `executePlan`
already takes `createContext(stepFile)` as a port; it gains its counterpart,
`disposeContext(stepFile, state)`, and calls it as section 2 describes. The
shell supplies both from the step-file registry.

### 5. Per port

Each port spells it the way it spells the factory:

| Port | Spelling |
| --- | --- |
| TypeScript, Dart | `steps(factory).dispose(fn)` |
| Python | `steps(factory, dispose=fn)` |
| Ruby | `steps(factory).dispose { \|state\| … }` |
| Kotlin | `steps(factory).dispose { state -> … }` |
| Java, .NET | `Steps.state(factory).dispose(fn)` |
| Rust, Go | a second function beside the state constructor |

The exact spellings are settled per port when it is implemented. What is fixed
is the contract in sections 2 and 3.

### 6. The corpus that pins it

A new conformance bundle whose step file records each factory and dispose call,
with goldens for: an example that passes, one whose step throws, one whose
steps come from two step files (the order), one whose stimulus replaces the
state (which value dispose receives), and one whose dispose throws after a pass
and after a failure. `parity.json` gains a `dispose` capability.

## Consequences

- **The registry, the setup file and the config wiring go away** in every
  project that holds a resource in its state. The how-to guide loses a section,
  and `examples/typescript-vitest-levels` loses `closeDrivers` and
  `varar-setup.ts`.
- **"No lifecycle hooks" needs rewording, not retracting.** There are still no
  before/after hooks, no hooks that see the outcome, and nothing global. What
  exists is that a state which acquires can release. CLAUDE.md, the stimuli
  reference and `varar-for-cucumber-users` say so.
- **Per-run resources are still the framework's job.** Starting one server for
  the whole run, and resetting it between examples, stays in the framework's
  global setup. Dispose is per example.
- **Every port changes**: the registry, the executor and the adapters.
- **Nothing breaks.** A step file without a dispose is unaffected.

## Alternatives considered

- **Keep `afterEach` and the registry.** The status quo. Rejected for the
  defects listed in the context: it is boilerplate in every project, different
  in every port, and silently leaky.
- **The language's own disposal protocol on the state** (`Symbol.asyncDispose`,
  a context manager, `AutoCloseable`, `IDisposable`, `Drop`). Attractive because
  it adds no API. Rejected: a stimulus replaces the state with a new value, and
  a spread or a record copy does not reliably carry a protocol method with it,
  so whether disposal runs would depend on how each stimulus happened to build
  its return. An explicit function that receives the last state has no such
  trap. A project is free to implement its dispose by calling the protocol.
- **General `before`/`after` hooks** as in Cucumber. Rejected, for the original
  reason: they become a second place where test logic lives, out of sight of the
  oath. Dispose is narrower by construction.
- **The factory returns `[state, dispose]`.** One fewer method, but it changes
  the factory's return type for everyone and reads badly in the typed ports.
- **Dispose receives the initial state.** Simpler to explain, but a stimulus
  that swaps a resource (logs in as another user, opens a second page) would
  leave the new one open.

## Open questions

1. **Should dispose see whether the example failed?** A browser driver wants to
   save a screenshot only on failure. Giving it the outcome moves it a step
   towards being a hook. The alternative is that the driver takes the
   screenshot itself when one of its methods throws.
2. **Should a dispose error on an already-failed example be an error or a
   warning in the run result?** Section 3 says "reported with it"; the wire
   format has one `failure` per example today.
