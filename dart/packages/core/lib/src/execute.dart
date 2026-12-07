import 'dart:async';

import 'cell_diff.dart';
import 'doc_string_diff.dart';
import 'errors.dart';
import 'failure_anchor.dart';
import 'param_diff.dart';
import 'plan.dart';
import 'ports.dart';
import 'release.dart';
import 'step_role.dart';

final class StepObservation {
  const StepObservation({
    required this.exampleName,
    required this.exampleIndex,
    required this.ordinal,
    required this.stepFile,
    required this.passed,
    this.failure,
  });
  final String exampleName;

  /// 0-based index within `plan.examples`.
  final int exampleIndex;

  /// 1-based index within the example.
  final int ordinal;
  final String stepFile;
  final bool passed;
  final StepFailure? failure;
}

/// Maps a step file to its fresh initial state. Called once per (example,
/// step file) pair on demand. `scope` is a fresh, opaque value per example
/// run, handed to both [CreateContext] and [ReleaseContext], so a shell that
/// remembers what a factory acquired (ADR 0021) can tell one example's
/// resources from another's.
typedef CreateContext = FutureOr<Object?> Function(String stepFile, ExampleScope scope);

/// The counterpart of [CreateContext] (ADR 0021): release what the state of
/// `stepFile` acquired. Called once per example for every step file whose
/// factory was called — also when that factory threw, with `state` null —
/// after the last step, whatever happened, in reverse order of creation.
/// `failure` is what failed the example (null when it passed): the error the
/// example will report, decided before any release runs. A release reports
/// its errors by returning them (so every resource is released even when one
/// fails) or by throwing; either way they are reported IN ADDITION to the
/// example's own failure, never instead of it.
typedef ReleaseContext =
    FutureOr<List<ReleaseFailure>> Function(
      String stepFile,
      Object? state,
      Object? failure,
      ExampleScope scope,
    );

final class QueuedExample {
  const QueuedExample(this.name, this.run, this.lines);
  final String name;

  /// Runs the example. Completes normally on a pass; throws a [StepFailure]
  /// on a failure.
  final Future<void> Function() run;
  final List<int> lines;
}

/// Run a plan only to collect its examples into an ordered queue, leaving the
/// caller to invoke each `run()` itself.
List<QueuedExample> collectExamples(
  ExecutionPlan plan, {
  Reporter? reporter,
  CreateContext? createContext,
  ReleaseContext? releaseContext,
  void Function(StepObservation)? observer,
}) {
  final queue = <QueuedExample>[];
  executePlan(
    plan,
    sink: _QueueSink(queue),
    reporter: reporter,
    createContext: createContext,
    releaseContext: releaseContext,
    observer: observer,
  );
  return queue;
}

final class _QueueSink implements TestSink {
  _QueueSink(this.queue);
  final List<QueuedExample> queue;
  @override
  void example(String name, Future<void> Function() run, List<int> lines) =>
      queue.add(QueuedExample(name, run, lines));
}

void executePlan(
  ExecutionPlan plan, {
  required TestSink sink,
  Reporter? reporter,
  CreateContext? createContext,
  ReleaseContext? releaseContext,
  void Function(StepObservation)? observer,
}) {
  for (final d in plan.diagnostics) {
    reporter?.diagnostic(d);
  }
  final path = plan.doc.path;
  for (var exampleIndex = 0; exampleIndex < plan.examples.length; exampleIndex++) {
    final ex = plan.examples[exampleIndex];
    sink.example(
      ex.name,
      () => _runExample(ex, exampleIndex, path, createContext, releaseContext, observer),
      {for (final s in ex.steps) s.matchSpan.startLine}.toList(),
    );
  }
}

Future<void> _runExample(
  PlannedExample ex,
  int exampleIndex,
  String path,
  CreateContext? createContext,
  ReleaseContext? releaseContext,
  void Function(StepObservation)? observer,
) async {
  // One state value per step file within this example, created lazily.
  final stateByFile = <String, Object?>{};
  // The step files whose factory was called, in order — including one whose
  // factory threw, which may still have acquired something.
  final created = <String>[];
  final scope = ExampleScope();
  Object? lastReturn;
  StepFailure? thrown;

  void observe(int ordinal, PlannedStep step, StepFailure? failure) => observer?.call(
    StepObservation(
      exampleName: ex.name,
      exampleIndex: exampleIndex,
      ordinal: ordinal,
      stepFile: step.stepDef.expressionSourceFile,
      passed: failure == null,
      failure: failure,
    ),
  );

  for (var i = 0; i < ex.steps.length; i++) {
    final step = ex.steps[i];
    final file = step.stepDef.expressionSourceFile;
    // A trailing data table or doc string is passed as the LAST handler
    // argument: a table as rows of cells (header row first), a doc string as a
    // plain string.
    final table = step.dataTable;
    final docString = step.docString;
    final extra = <Object?>[
      if (table != null)
        [table.header.cells, for (final r in table.rows) r.cells]
      else if (docString != null)
        docString.content,
    ];
    try {
      // A factory that throws fails the step that needed its state.
      if (!created.contains(file)) {
        created.add(file);
        stateByFile[file] = createContext == null ? null : await createContext(file, scope);
      }
      final returned = await step.stepDef.handler(stateByFile[file], [...step.args, ...extra]);
      lastReturn = returned;
      switch (step.stepDef.kind) {
        case StepKind.stimulus:
          // A stimulus REPLACES state: what it returns IS the next state.
          // Returning nothing leaves it unchanged.
          if (returned != null) stateByFile[file] = returned;
        case StepKind.sensor:
          // Header-bound rows are compared after the loop via ex.rowChecks.
          if (ex.rowChecks == null) _checkSensorReturn(step, returned, extra.length);
      }
    } catch (err, stackTrace) {
      thrown = _failureAt(err, stackTrace, step, path);
      observe(i + 1, step, thrown);
      break;
    }
    observe(i + 1, step, null);
  }

  final rowChecks = ex.rowChecks;
  if (thrown == null && rowChecks != null && rowChecks.isNotEmpty) {
    // Like a slotted sensor, a header-bound row step must answer the row it is
    // bound to: no return means nothing was compared.
    final lastStep = ex.steps.last;
    Object? rowError;
    if (lastReturn == null) {
      rowError = ReturnShapeError(
        'a header-bound row step must return a row object with one value per bound cell, got nothing',
      );
    } else {
      try {
        final bad = [
          for (final d in compareRow(lastReturn, rowChecks))
            if (!d.ok) d,
        ];
        if (bad.isNotEmpty) rowError = CellMismatchError(bad);
      } on ReturnShapeError catch (e) {
        rowError = e;
      }
    }
    if (rowError != null) {
      thrown = _failureAt(rowError, StackTrace.current, lastStep, path);
      observe(ex.steps.length, lastStep, thrown);
    }
  }

  // The example's verdict, decided before release: what it will report.
  Object? failure;
  if (ex.expectedFail) {
    if (thrown == null) {
      final e = UnexpectedPassError();
      failure = ex.steps.isEmpty ? e : _failureAt(e, StackTrace.current, ex.steps.last, path);
    } else {
      final expected = ex.expectedErrorMessage;
      if (expected != null && !thrown.message.contains(expected)) failure = thrown;
    }
  } else {
    failure = thrown;
  }

  // Release every state that was created, last first (ADR 0021). One release
  // that fails does not stop the others.
  final releaseFailures = <ReleaseFailure>[];
  if (releaseContext != null) {
    for (final file in created.reversed) {
      try {
        releaseFailures.addAll(await releaseContext(file, stateByFile[file], failure, scope));
      } catch (err, stackTrace) {
        releaseFailures.add(ReleaseFailure(err, stackTrace));
      }
    }
  }
  if (failure != null) {
    // Every failure that can follow a created state passed through a step, so
    // it is a StepFailure and can carry the release errors beside it.
    if (releaseFailures.isNotEmpty && failure is StepFailure) {
      throw failure.withReleaseFailures(releaseFailures);
    }
    throw failure;
  }
  if (releaseFailures.isNotEmpty) throw ReleaseError(releaseFailures);
}

// A sensor's comparison slots are its expression parameters followed by the
// trailing data table or doc string, if any. Zero slots: a returned value is a
// mistake. One slot: the return IS that slot's value (never read as a list, so
// a parameter type transforming to a list is compared as-is). Two or more: a
// list, one element per slot. With one or more slots the return is REQUIRED.
void _checkSensorReturn(PlannedStep step, Object? returned, int extraCount) {
  final slotCount = step.args.length + extraCount;
  if (slotCount == 0) {
    if (returned != null) {
      throw ReturnShapeError(
        'this sensor has no parameters, data table or doc string — nothing to compare a return value against (throw to fail, return nothing to pass)',
      );
    }
    return;
  }
  if (returned == null) {
    throw ReturnShapeError(
      'a sensor with $slotCount slot(s) must return one value per slot, got nothing',
    );
  }
  final List<Object?> slots;
  if (slotCount == 1) {
    slots = [returned];
  } else {
    if (returned is! List) {
      throw ReturnShapeError(
        'a sensor with $slotCount slots must return a list of $slotCount values, got ${returned.runtimeType}',
      );
    }
    if (returned.length != slotCount) {
      throw ReturnShapeError(
        'sensor return must have $slotCount element(s), got ${returned.length}',
      );
    }
    slots = returned;
  }
  // Inline parameters: slots[0..args.length) vs the captured args.
  final paramDiffs = [
    for (final d in compareParams(
      slots.sublist(0, step.args.length),
      step.args,
      step.paramSpans,
      step.paramTexts,
      step.formats,
    ))
      if (!d.ok) d,
  ];
  if (paramDiffs.isNotEmpty) throw CellMismatchError(paramDiffs);
  // A trailing table / doc string occupies the last slot.
  final table = step.dataTable;
  final docString = step.docString;
  if (table != null) {
    final bad = [
      for (final d in compareTable(slots[step.args.length], table))
        if (!d.ok) d,
    ];
    if (bad.isNotEmpty) throw CellMismatchError(bad);
  } else if (docString != null) {
    final diff = compareDocString(slots[step.args.length], docString.content, docString.span);
    if (diff != null) throw CellMismatchError([diff]);
  }
}

// Wrap a caught error with where it points. A step spliced in by a reference
// block has spans in the document it was WRITTEN in, so the failure names that
// file.
StepFailure _failureAt(Object err, StackTrace stackTrace, PlannedStep step, String oathPath) {
  if (err is StepFailure) return err;
  return StepFailure(
    error: err,
    stackTrace: stackTrace,
    anchor: failureAnchor(err, step.matchSpan),
    path: step.docPath ?? oathPath,
    docPath: step.docPath,
    stepText: step.text.length > 60 ? '${step.text.substring(0, 60)}…' : step.text,
  );
}
