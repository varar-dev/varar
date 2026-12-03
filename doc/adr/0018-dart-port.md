# ADR 0018 — Dart as a supported language (full pipeline port)

- **Status:** Accepted
- **Date:** 2026-12-02
- **Deciders:** Aslak Hellesøy
- **Tags:** dart, language-support, cross-language, cucumber-expressions

## Context

A Dart port was requested in [#127](https://github.com/varar-dev/varar/issues/127),
on the strength of the official `cucumber_expressions` package having reached
pub.dev. Dart was not among the languages [ADR 0001](0001-second-language-python.md)
weighed, so the choice is recorded here.

Why it is worth a port:

- **The dependency exists.** Every port stands on the official
  cucumber-expressions library for its language. Dart now has one.
- **Cheap offsets.** Dart strings are UTF-16 code-unit indexed, like
  JavaScript's — the unit every golden span uses. No conversion layer, where
  Python, Rust and Go each needed one.
- **A JSON reader in the standard library** (`dart:convert`), so goldens compare
  by content with no module of the port's own.

Dart shares a runtime with no existing port, so by the skill's rule it is a
**full pipeline port**, gated on all four conformance artifacts.

## Decision

**Support Dart as a full pipeline port**, as a pub workspace rooted at `dart/`
with the same package shape as every other port: `varar_core` (pure pipeline),
`varar` (author facade), `varar_config`, `varar_runner`, and the `varar_test`
adapter ([ADR 0019](0019-dart-test-integration.md)). Correctness is proven by
reproducing `conformance/bundles/*/golden/*.json` (four artifacts, every
bundle), `conformance/config/cases/*`, and `conformance/run-results/`; drift is
gated by the translated unit tests.

### Author-API fork points

- **Registration: a value per step file, listed by the test entry point.**
  Dart has no import-for-side-effect — a top-level `final` is initialised
  lazily, on first read — so the TypeScript/Python accumulator cannot work. A
  step file instead declares one top-level `Steps` value, built with cascades:

  ```dart
  typedef Ctx = ({int count});

  final counter = steps<Ctx>(() => (count: 0))
    ..stimulus('I increment', (Ctx state) => (count: state.count + 1))
    ..sensor('The count is {int}', (Ctx state) => state.count);
  ```

  and the project's `test/varar_test.dart` hands them to `runVarar([counter])`.
  This is the Kotlin shape (`val steps = steps(::Ctx) { … }`) in Dart's own
  idiom. There is no global mutable state: a registry is built from the values
  it is given, each run.

- **State: full replacement, in the author's own type.** `Steps<C>` is generic
  in the state. A stimulus returns the complete next `C` or nothing; records
  (with a `typedef`) are the natural immutable carrier. The core treats state
  as opaque. Because `C` is reified, the facade can check that what a stimulus
  returned *is* a `C` and raise `ReturnShapeError` otherwise — a stimulus
  written `=> state.count + 1` fails loudly instead of replacing the state with
  an `int`.

- **Handlers are plain closures, applied by arity.** A handler is declared
  `Function` and invoked with `Function.apply`. Dart cannot ask a function for
  its arity without mirrors, but it can test it: `f is Function(Never, Never)`
  is true exactly when `f` accepts two positional arguments. The facade calls
  the handler with the longest prefix of `[state, ...args]` it accepts, so a
  handler declares only what it needs (`() {}`, `(Ctx state) => …`) — the
  leniency TypeScript authors get from JavaScript. The price is that parameter
  types must be written out (`(Ctx state, int n)`), since nothing can infer
  them from the expression; a wrong one is a `TypeError` when the step runs.

- **Step source location** comes from the call site: `steps()`, `stimulus()`
  and `sensor()` read `StackTrace.current` and take the first frame outside the
  facade's own library. The file is the step file (its stem is the trace's
  `stepFile`), the line is diagnostic only. This reads the Dart VM's frame
  format; a web build would need its own.

- **Values are ordinary Dart objects.** No closed `Value` model: captures are
  `int`, `double`, `String`, or whatever a custom parameter type's `parse`
  returns. Comparison is deep over lists, maps and sets and `==` otherwise, so
  a record or a class with value equality just works.

- **Failures are a wrapper, not a decorated exception.** Dart can throw any
  object and has no way to attach a property to one, so an example's `run()`
  throws a `StepFailure` carrying the original error, its stack trace, and the
  anchor the executor resolved while it still knew the step.

- **Async is transparent.** The executor is `async` and awaits every handler
  and state factory.

### The cucumber-expressions dependency (three documented gaps)

The port depends on the official `cucumber_expressions` package and does not
reimplement the expression grammar. It differs from the other ports' library in
three ways, each handled as narrowly as possible:

1. **Version.** The other ports pin the 20.0.0 line; the only release on
   pub.dev is **20.1.0**, so that is the pin. The corpus is green against it.

2. **No public AST.** Parameter-type names and literal runs must be read from
   the expression's AST (a `{...}` scan miscounts escaped braces), but the
   library keeps its parser in `src/`. `varar_core` imports three `src/`
   libraries — the parser, the AST, and the constructor that skips the
   regular-expression heuristic — with the dependency pinned to an exact
   version so the import cannot break under it.

   *Update:* upstream now exports all three
   ([cucumber/cucumber-expressions#503](https://github.com/cucumber/cucumber-expressions/pull/503)).
   `varar_core` pins 20.2.0, the version upstream main carries, and the `src/`
   imports are gone. Until 20.2.0 is on pub.dev, the `dart/` workspace and the
   samples override it with the merge commit from git.

3. **No group offsets.** Dart's `RegExpMatch` reports where a match starts but
   not where its groups do, so the library's `Group` has no `start`/`end` below
   the root, and parameter spans cannot be read off it. `varar_core` takes the
   regexp the library generated and wraps every stretch between two parameters
   in a group of its own; a whole-string match is then a run of adjacent
   groups, and each parameter starts where the lengths before it add up to.
   This is surgery on a regexp's source, not a second implementation of the
   grammar. Bundles `11-emoji-offsets` and `12-combining-marks` pin the result.

The last two are best closed upstream (expose the AST; expose group offsets).
When they are, the `src/` imports and the instrumented regexp go.

### Not in v1

Inner-capture spans (`paramInnerSpans`, an editor concern only the TypeScript
port produces), snippet generation, a CLI, and running in the browser.

## Consequences

- Dart joins the conformance matrix with no change to any golden — only new
  `conformance/bundles/*/*.steps.dart` fixtures, reached from the workspace
  through one symlink (`dart/packages/conformance/test/bundles`).
- `dart` is a port directory for the `(spec)` commit rule: a cross-port change
  lands in `dart/` too, or says why not in a `Ports-deferred:` trailer.
- Publishing to pub.dev is **parked** (`PUB_DEV_ENABLED=0` in `release/lib.sh`),
  the way the Rust, .NET and Go ports started. Until it is live, Dart commits
  are `chore(dart):` and the sample is not synced to `varar-examples`.
- The LSP gains a Dart tree-sitter dialect; the rest of the editor layer is the
  shared TypeScript one.
