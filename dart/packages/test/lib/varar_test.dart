/// The `package:test` adapter (ADR 0019).
///
/// [runVarar] turns every Markdown example matched by `varar.config.json`
/// into one test — listed, filtered and reported by `dart test` like any
/// other — with failures anchored to the `.md` source. Drift is reconciled
/// against `varar.lock`: a clean run rewrites it, a drifted paragraph is a
/// failing test, and `VARAR_UPDATE=1` accepts drift instead.
///
/// From a project's `test/varar_test.dart`:
///
/// ```dart
/// import 'package:varar_test/varar_test.dart';
///
/// import 'varar/yahtzee.steps.dart';
///
/// void main() => runVarar([yahtzee]);
/// ```
library;

import 'dart:async';
import 'dart:io';

import 'package:test/test.dart';
import 'package:varar/registry.dart';
import 'package:varar/varar.dart';
import 'package:varar_config/varar_config.dart';
import 'package:varar_core/varar_core.dart';
import 'package:varar_runner/varar_runner.dart';

/// One enumerated test: an example to run, or a finding that fails on sight
/// (a drifted paragraph, an ambiguous step, a broken reference).
final class VararCase {
  const VararCase._({
    required this.oathPath,
    required this.name,
    required this.source,
    this.run,
    this.message,
    this.exampleName = '',
    this.lines = const [],
    this.referenced = const {},
    this.selected = true,
  });

  /// The oath's path relative to the project root, POSIX separators.
  final String oathPath;

  /// The test's name within its oath.
  final String name;
  final String source;

  /// Runs the example; throws a `StepFailure` when it fails. Null for a
  /// finding.
  final Future<void> Function()? run;

  /// Why a finding fails. Null for an example.
  final String? message;

  /// The example's identity in the run-result payload (ADR 0014).
  final String exampleName;
  final List<int> lines;

  /// The other documents this example's steps were spliced in from, by path.
  final Map<String, String> referenced;

  /// False when the run picked a group (ADR 0020) this example is not in: it
  /// is declared skipped, recorded as `skipped`, and never runs. Findings are
  /// always selected — drift and diagnostics are checked whatever the group.
  final bool selected;
}

// A planned example as the core's selectExamples sees it.
final class _Selectable implements SelectableExample {
  const _Selectable(this.oathPath, this.example);
  @override
  final String oathPath;
  final PlannedExample example;
  @override
  String get key => example.key;
  @override
  List<String> get tags => example.tags;
}

/// Enumerate every example (and every finding) of the oaths under [root],
/// without declaring a test — the unit-testable core of [runVarar].
///
/// Drift is reconciled here, once per oath: a clean run rewrites the baseline,
/// and unless [update] is set each drifted paragraph becomes a failing case.
/// Each paragraph that became an example as the baseline was rewritten is
/// written to [notices] (#120) — a notice, never a failure.
///
/// [group] is the group the run picked (ADR 0020): the examples outside it
/// are collected unselected. A group the config does not declare, a missing
/// selection file, or a selection file line that selects nothing throws a
/// [SelectionError] before anything is written.
List<VararCase> collectVarar(
  Iterable<Steps<Object?>> steps, {
  String root = '.',
  bool update = false,
  StringSink? notices,
  String? group,
}) {
  final config = readConfig(root);
  final store = FileBaselineStore(root);
  final files = findOaths(config, root);
  final sources = {for (final f in files) toOathPath(root, f): File(f).readAsStringSync()};
  final selector = group == null ? null : resolveGroup(root, config, group, sources.keys);
  final loaded = loadSteps(steps, group: group);

  // Drop baselines for oaths the config no longer discovers (#70). Once per
  // run, against everything the docs globs match — which this always is:
  // `dart test --name` filters the tests, not the discovery.
  // Whether a section is a standalone example depends on whether another oath
  // references it, which is whole-project knowledge (ADR 0016).
  final docs = {for (final e in sources.entries) e.key: parse(e.key, e.value)};
  final workspace = buildWorkspace(docs.values.toList());
  final plans = {
    for (final MapEntry(:key, :value) in docs.entries)
      key: plan(value, loaded.registry, workspace, config.diagnostics),
  };

  // The whole project is planned at once, so the group selects from every
  // example in one call — a selection file line naming an example of no oath
  // fails here, before any example runs or the lock is touched. Planning,
  // diagnostics and drift still cover every example.
  final selected =
      selector == null
          ? null
          : selectExamples(selector, [
            for (final MapEntry(:key, :value) in plans.entries)
              for (final example in value.examples) _Selectable(key, example),
          ]).map((s) => s.example).toSet();

  final pruned = pruneLock(lockText: store.read(), keepPaths: sources.keys, update: update);
  if (pruned.lockText != null) store.write(pruned.lockText!);

  final cases = <VararCase>[];
  for (final MapEntry(key: oathPath, value: source) in sources.entries) {
    final doc = docs[oathPath]!;
    final executionPlan = plans[oathPath]!;
    final queued = collectExamples(
      executionPlan,
      createContext: loaded.createContext,
      releaseContext: loaded.releaseContext,
      // An image block's file (ADR 0023) is found from the project root.
      resolveImage: imageResolver(root),
    );
    final names = exampleNames(executionPlan);
    final referenced = referencedSources(executionPlan, workspace);
    for (var i = 0; i < queued.length; i++) {
      final example = executionPlan.examples[i];
      cases.add(
        VararCase._(
          oathPath: oathPath,
          name: names[i],
          source: source,
          run: queued[i].run,
          exampleName: example.name,
          lines: exampleLines(example),
          referenced: referenced,
          selected: selected == null || selected.contains(example),
        ),
      );
    }

    // A plan diagnostic is an author mistake nothing else would report: an
    // ambiguous step runs no example at all, so without this it would pass.
    for (final d in executionPlan.diagnostics) {
      if (d.severity != Severity.error) continue;
      cases.add(
        VararCase._(
          oathPath: oathPath,
          name: 'varar:diagnostic:${d.code}',
          source: source,
          message: '$oathPath:${d.span.startLine}:${d.span.startCol}: ${d.message}',
        ),
      );
    }

    // Drift reconciliation (ADR 0002): never silently accepted.
    final reconciled = reconcileLock(
      lockText: store.read(),
      oathPath: oathPath,
      doc: doc,
      plan: executionPlan,
      update: update,
    );
    if (reconciled.lockText != null) store.write(reconciled.lockText!);
    for (final fresh in reconciled.newExamples) {
      (notices ?? stderr).writeln(newExampleNotice(oathPath, fresh));
    }
    for (final drift in reconciled.drifts) {
      cases.add(
        VararCase._(
          oathPath: oathPath,
          name: 'varar:drift:${drift.line}',
          source: source,
          message:
              '$oathPath:${drift.line}: '
              '${driftDetected(name: drift.name, span: drift.span).message}',
        ),
      );
    }
  }
  return cases;
}

/// Declares one test: what `test` does, plus a value — the fixture — handed to
/// the body. `testWidgets` from `package:flutter_test` is one, with the
/// `WidgetTester` as its fixture.
typedef TestDeclarer<F> = void Function(String description, Future<void> Function(F fixture) body);

const _fixtureKey = #varar.fixture;

/// The fixture of the example that is running: the value the `declare:`
/// function given to [runVarar] handed it — the `WidgetTester`, when that
/// function is `testWidgets`.
///
/// Call it from a state factory or a handler:
///
/// ```dart
/// final counter = steps<Ctx>(() => (tester: fixture<WidgetTester>(), taps: 0))
///   ..stimulus('I tap the button', (Ctx state) async {
///     await state.tester.tap(find.byType(FloatingActionButton));
///     await state.tester.pump();
///   });
/// ```
T fixture<T>() {
  final value = Zone.current[_fixtureKey];
  if (value is T) return value;
  throw StateError(
    value == null
        ? 'fixture<$T>() was called outside an example declared with a fixture. '
            'Declare the examples with one, e.g. runVarar([...], declare: testWidgets).'
        : 'fixture<$T>() was called, but this example\'s fixture is a ${value.runtimeType}.',
  );
}

/// Declare one test per Markdown example of the project at [root] (the
/// directory `dart test` runs in), grouped by oath. [steps] is every step
/// file's `Steps`.
///
/// Set `VARAR_UPDATE=1` to accept drift and re-record `varar.lock`, and
/// `VARAR_GROUP=<name>` to run only the examples of a group `varar.config.json`
/// declares (ADR 0020) — every other example is reported skipped.
///
/// By default each example is a plain `test`. Pass [declare] to declare them
/// another way — `declare: testWidgets` runs every example as a Flutter widget
/// test, with the `WidgetTester` available to its steps through [fixture].
void runVarar<F>(Iterable<Steps<Object?>> steps, {String root = '.', TestDeclarer<F>? declare}) {
  final update = const {'1', 'true'}.contains(Platform.environment['VARAR_UPDATE']);
  final picked = groupFromEnv(Platform.environment);
  final cases = collectVarar(steps, root: root, update: update, group: picked);
  // Run results for the language server (ADR 0014), written once every test
  // has finished — under .varar/<group>/ for a group run.
  final results = ResultsCollector(group: picked);
  tearDownAll(() => results.flush(root));

  final byOath = <String, List<VararCase>>{};
  for (final c in cases) {
    (byOath[c.oathPath] ??= []).add(c);
  }
  for (final MapEntry(key: oathPath, value: oathCases) in byOath.entries) {
    group(oathPath, () {
      for (final c in oathCases) {
        if (!c.selected) {
          // package:test's own skip, declared rather than decided in the body:
          // the example never runs, not even a `declare:` function's setup.
          results.record(
            c.oathPath,
            c.source,
            ExampleResult.skipped(name: c.exampleName, lines: c.lines),
            c.referenced,
          );
          test(c.name, () {}, skip: 'not in the group picked with VARAR_GROUP=$picked');
          continue;
        }
        Future<void> body() async {
          final run = c.run;
          if (run == null) fail(c.message!);
          try {
            await run();
          } catch (error, stackTrace) {
            // Built from the failure itself: it carries the anchor the
            // executor resolved, so an editor underlines the failing step —
            // and, beside it, whatever failed while releasing the state.
            final failures = toExampleFailures(
              error,
              c.oathPath,
              c.lines.isEmpty ? 0 : c.lines.first,
            );
            results.produce(error);
            results.record(
              c.oathPath,
              c.source,
              ExampleResult(
                name: c.exampleName,
                passed: false,
                lines: c.lines,
                failure: failures.failure,
                releaseFailures: failures.releaseFailures,
              ),
              c.referenced,
            );
            Error.throwWithStackTrace(
              TestFailure(renderFailure(error)),
              error is StepFailure ? error.stackTrace : stackTrace,
            );
          }
          results.record(
            c.oathPath,
            c.source,
            ExampleResult(name: c.exampleName, passed: true, lines: c.lines),
            c.referenced,
          );
        }

        if (declare == null) {
          test(c.name, body);
        } else {
          declare(c.name, (fixture) => runZoned(body, zoneValues: {_fixtureKey: fixture}));
        }
      }
    });
  }
}
