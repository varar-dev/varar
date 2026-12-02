# Varar sample: Dart + package:test

A small, standalone sample project that runs Markdown oaths as tests with
[Varar](https://varar.dev), driven by `dart test`. Copy it as the starting point
for your own project.

The `.md` files in the `varar/` directory are the oaths — they run as tests.

## Run it

```sh
dart pub get
dart test                       # one test per example, all green
dart test --reporter expanded   # lists every example (30 total)
dart test --name yahtzee        # run a single oath
VARAR_UPDATE=1 dart test        # accept drift (rewrites varar.lock)
```

Each Markdown example becomes one test, grouped under its oath's path and
reported by `dart test` like any other — see
[ADR 0019](https://github.com/varar-dev/varar/blob/main/doc/adr/0019-dart-test-integration.md).

## How it fits together

- **`varar.config.json`** is the single source of truth: `docs.include` globs
  the Markdown oaths. (`steps` tells the editor tooling where the step files
  are; Dart compiles them in, so nothing is globbed at run time.)
- **`test/varar/*.steps.dart`** define the steps, one file per oath and named
  after it (`library.md` → `library.steps.dart`). Each is a top-level `final`
  built with cascades: `steps(factory)..stimulus(…)..sensor(…)`. State is the
  file's own type — here a record — and a stimulus returns the whole next
  state.
- **`lib/*.dart`** is the domain code under test. It speaks plain Dart types
  (`DateTime`, a `Money` record) — every bit of the document's own notation
  (`June 1, 2026`, `50p`, `£2.50`) is parsed and rendered in the step file's
  `..param(…)` declarations, never in the domain.
- **`test/varar_test.dart`** wires it into `dart test` with `runVarar([...])`.
  Dart has no import-for-side-effect, so each step file's `Steps` is listed
  there.
- **`varar.lock`** is the committed drift baseline: if a paragraph that was an
  example stops matching any step, the run fails until you fix the step or
  accept the drift with `VARAR_UPDATE=1`.
- **`pubspec_overrides.yaml`** exists only inside the varar monorepo, where it
  points the sample at the local packages.
