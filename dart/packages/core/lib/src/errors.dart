import 'cell_diff.dart';
import 'release.dart';
import 'span.dart';

/// A failure the core itself raises. `toString()` is the bare message, so an
/// `error` fence matches the same text in every port.
sealed class VararError implements Exception {
  VararError(this.message);
  final String message;
  @override
  String toString() => message;
}

/// One or more compared CELLS differ — an inline capture, a table cell, a
/// header-bound row's cell, or a doc string. Carries the mismatched cells so
/// adapters render and record them.
final class CellMismatchError extends VararError {
  CellMismatchError(this.cells) : super(cells.map((c) => c.message).join('; '));
  final List<CellMismatch> cells;
}

/// The project's comparator wiring is wrong (ADR 0023): none registered for
/// the image's media type, or an image that is not a file in the project. An
/// author mistake, not a difference between two images.
final class ComparatorError extends VararError {
  ComparatorError(super.message);
}

/// The step returned the wrong TYPE or SHAPE (a non-list where a table was
/// input, a row count that is off, an unknown column). An author mistake, not
/// a value diff.
final class ReturnShapeError extends VararError {
  ReturnShapeError(super.message);
}

/// A selection file line that selects nothing (ADR 0020 §3): the selection
/// must never shrink quietly, so the group fails instead. One error carries
/// every such line, one per message line, in file order.
final class SelectionError extends VararError {
  SelectionError(super.message);
}

/// An example carrying an `error` fence ran without failing.
final class UnexpectedPassError extends VararError {
  UnexpectedPassError([super.message = 'expected the example to fail, but it passed']);
}

/// Releasing the state of an example whose steps all passed failed (ADR
/// 0021). Holds every release error, in the order they were raised.
final class ReleaseError extends VararError {
  ReleaseError(this.failures)
    : super(
        failures.length == 1
            ? "releasing the example's state failed: ${failures.single.message}"
            : "releasing the example's state failed ${failures.length} times:\n"
                '${failures.map((f) => '  - ${f.message}').join('\n')}',
      );
  final List<ReleaseFailure> failures;
}

/// A registration-time (author wiring) error — never a step failure.
final class RegistryError implements Exception {
  RegistryError(this.message);
  final String message;
  @override
  String toString() => message;
}

/// A caught step failure plus where it points in the Markdown. This is what an
/// example's `run()` throws: the original error (a [VararError], or whatever
/// the handler threw), its stack trace, and the anchor the executor resolved
/// while it still knew the step.
final class StepFailure implements Exception {
  StepFailure({
    required this.error,
    required this.stackTrace,
    required this.anchor,
    required this.path,
    required this.stepText,
    this.docPath,
    this.releaseFailures = const [],
  });

  /// The original error.
  final Object error;
  final StackTrace stackTrace;

  /// Where the failure points: the first mismatched cell, else the step.
  final Span anchor;

  /// The document [anchor] belongs to — the oath, or the one a spliced step
  /// was written in.
  final String path;

  /// Set only when the step was spliced in from another oath (ADR 0016).
  final String? docPath;
  final String stepText;

  /// Errors raised while releasing the example's state (ADR 0021), reported
  /// beside this failure, never instead of it. Empty when there were none.
  final List<ReleaseFailure> releaseFailures;

  /// This failure, carrying [failures] from releasing the example's state.
  StepFailure withReleaseFailures(List<ReleaseFailure> failures) => StepFailure(
    error: error,
    stackTrace: stackTrace,
    anchor: anchor,
    path: path,
    stepText: stepText,
    docPath: docPath,
    releaseFailures: failures,
  );

  String get message => errorMessage(error);

  @override
  String toString() => '$message\n    at $stepText ($path:${anchor.startLine}:${anchor.startCol})';
}

/// The message of anything thrown: a core error's bare message, an
/// `Exception('…')` without its `Exception: ` prefix, else `toString()`.
String errorMessage(Object? error) {
  if (error is VararError) return error.message;
  if (error is StepFailure) return error.message;
  final text = error.toString();
  const prefix = 'Exception: ';
  return text.startsWith(prefix) ? text.substring(prefix.length) : text;
}
