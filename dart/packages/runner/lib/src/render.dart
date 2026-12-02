import 'package:varar_core/varar_core.dart';

/// A human-readable rendering of a failure, anchored to the Markdown. It
/// reuses the core's diff payloads — the text is never re-derived here.
String renderFailure(Object failure) {
  if (failure is! StepFailure) return errorMessage(failure);
  final where = '${failure.path}:${failure.anchor.startLine}:${failure.anchor.startCol}';
  final cause = failure.error;
  if (cause is CellMismatchError) {
    return [
      'Cell mismatch at $where — ${failure.stepText}',
      for (final cell in cause.cells)
        if (!cell.ok)
          '  ${failure.path}:${cell.span.startLine}:${cell.span.startCol} | ${cell.column} — '
              'expected: ${cell.expected}, actual: ${cell.actual}',
    ].join('\n');
  }
  return '${failure.message}\n  at $where — ${failure.stepText}';
}
