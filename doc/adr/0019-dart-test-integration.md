# ADR 0019 — Dart `package:test` and `flutter test` integration via runtime-declared tests

- **Status:** Accepted
- **Date:** 2026-12-02
- **Deciders:** Aslak Hellesøy
- **Tags:** dart, flutter, package-test, test-runner-adapter, cross-language

## Context

Dart is a full pipeline port ([ADR 0018](0018-dart-port.md)). Like every other
port its test-framework adapter must give **one independently selectable and
reportable test per Markdown example**, failures anchored to the `.md` source,
and a **drift gate** ([ADR 0002](0002-drift-detection-and-acknowledgment.md)).
Dart has two test runners that matter: `dart test` (`package:test`), for
Dart code generally, and `flutter test` (`package:flutter_test`), which is how
most Dart is tested, because most Dart is Flutter. `flutter_test` is built on
the same `test_api`: both find the test being declared through the same zone
key, so a test declared by `package:test`'s `test()` runs under `flutter test`.
What `flutter_test` adds is `testWidgets`, whose body receives a `WidgetTester`
and runs in fake time — the only way to pump and tap widgets.

`package:test` declares tests by *calling* `group()` and `test()` while a test
file's `main()` runs, so the set of tests can come from data read at that
moment. That is the same affordance Go's `t.Run` gave ADR 0011, and it makes a
code generator unnecessary.

### Options considered

**A. `build_runner` code generation.** Generate a `_test.dart` per oath. Gives
static test files, but adds a build step that must be re-run on every oath
edit, a second parse, and a dependency most projects would carry only for this.
Rejected.

**B. A custom `dart test` platform or a wrapper executable.** A `dart run
varar` command that owns discovery and reporting. It would not be `dart test`:
no IDE test tree, no `--name` filter, no reporters. Rejected — the same reason
no port ships its own runner.

**C. One ordinary test file that declares the tests at load time (chosen).** The
project writes `test/varar_test.dart`:

```dart
import 'package:varar_test/varar_test.dart';

import 'varar/counter.steps.dart';

void main() => runVarar([counter]);
```

`runVarar` reads `varar.config.json`, plans every oath, and declares one
`group` per oath and one `test` per example.

## Decision

**Adopt option C.** The enumeration is factored into `collectVarar`, which
returns the cases without declaring anything, so discovery and the drift gate
are unit-tested without a test runner inside a test runner; `runVarar` is the
thin `package:test` wrapper over it.

- **Step files are listed explicitly.** Dart has no import-for-side-effect and
  no way to load a library by path at run time short of spawning an isolate, so
  the entry point imports each step file and passes its `Steps` value. The
  `steps` globs in `varar.config.json` remain what the editor tooling reads.
- **Collection.** One test per example, named by its planned name (ADR 0017)
  inside a group named by the oath's path: `dart test --name 'varar/yahtzee.md'`
  selects an oath, and the expanded reporter lists every example.
- **Everything is declared synchronously.** `package:test` wants its
  declarations made before `main` returns, so discovery uses synchronous file
  I/O and the core's reconciliation is split into a pure `reconcileLock` /
  `pruneLock` (lock text in, verdict and next lock text out) with the
  store-backed `reconcileDrift` / `pruneBaselines` layered over them.
- **Failure rendering** reuses the core's payloads via the runner's
  `renderFailure`, and rethrows as a `TestFailure` with the *handler's* stack
  trace, so the frames that print are the step's, not the adapter's.
- **Findings are tests.** A drifted paragraph becomes a failing test
  (`varar:drift:<line>`), and so does every error-severity plan diagnostic
  (`varar:diagnostic:<code>`, failing with `<oath>:<line>:<col>: <message>`),
  as in every port: an ambiguous step plans no example at all, so without a
  test of its own it would simply pass (ADR 0016).
- **Drift gate.** Each oath is reconciled against `varar.lock`; a clean run
  rewrites it, and `VARAR_UPDATE=1` (or `true`) accepts drift. Stale entries
  are pruned once per run against everything the `docs` globs match — which is
  always the full set here, since `--name` filters tests, not discovery — and
  only under update. A paragraph that became an example is a notice on stderr.
- **Run results** (ADR 0014) are collected as tests finish and written from a
  `tearDownAll`, in document order.
- **Fixtures.** `package:test` has no fixture injection to bridge; handlers
  keep the core signature.

### Flutter: one adapter, with a declarer hook

The same adapter serves both runners, verified under `flutter test` by
`examples/flutter-test` (smoke-contracted like every sample). Two things make
that hold:

- **The `test` floor stays low.** `flutter_test` pins `test_api` exactly, which
  in turn decides the newest `package:test` a Flutter project can resolve
  (1.26.3 for Flutter 3.38). `varar_test` depends on `test: ^1.25.0` and uses
  nothing newer; its tests pass on 1.25.15.
- **`declare:` instead of a second adapter.** `runVarar` takes an optional
  `TestDeclarer<F>` — `void Function(String, Future<void> Function(F))` — and
  declares each example through it. `testWidgets` has exactly that shape, so
  `runVarar([counter], declare: testWidgets)` makes every example a widget
  test, with `F` inferred as `WidgetTester`. The adapter runs the example in a
  zone holding that value, and `fixture<T>()` returns it to a state factory or
  a handler. Varar's packages take no dependency on Flutter.

Rejected: a separate `varar_flutter_test` package depending on `flutter_test`.
It would need the Flutter SDK to build, test and publish, and would duplicate
the adapter for the sake of one function argument. Also rejected: passing the
fixture to the state factory as an argument — `steps<C>` would have to take an
untyped `Function`, losing the inference of `C` for every user, Flutter or not.

Not supported: device-side `integration_test`. It runs the test on a device or
emulator, where the oaths on the host's disk cannot be read; it would need the
oaths bundled as assets.

## Consequences

- Native `dart test` selection, reporters, IDE integration and exit codes, with
  no build step: editing an oath changes the test set on the next run.
- A new step file must be added to `test/varar_test.dart`. Forgetting it does
  not fail silently for long — the oath's paragraphs match nothing, and the
  drift gate reports them once a baseline exists — but it is one line the other
  dynamic ports do not need.
- The adapter is wired into the adapter smoke contract through
  `examples/dart-test` and, under `flutter test`, `examples/flutter-test`.
- `make dart` and the Dart CI workflow need Flutter for the second sample;
  the version is pinned in the repo-root `.tool-versions`.
