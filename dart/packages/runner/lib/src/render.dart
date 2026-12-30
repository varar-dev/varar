import 'package:varar_core/varar_core.dart';

/// A human-readable rendering of a failure, anchored to the Markdown. It
/// reuses the core's diff payloads — the text is never re-derived here.
///
/// `package:test` shows one error per test. When releasing the example's state
/// also failed (ADR 0021), the example's own failure stays first, and the
/// release errors are appended so they are on screen too. A passed example
/// whose release failed threw a `ReleaseError`, which already says so.
String renderFailure(Object failure) {
  final released = failure is StepFailure ? failure.releaseFailures : const <ReleaseFailure>[];
  final own = _renderOwn(failure);
  if (released.isEmpty) return own;
  return "$own\n\nReleasing the example's state also failed:\n"
      '${released.map((r) => '  - ${r.message}').join('\n')}';
}

String _renderOwn(Object failure) {
  if (failure is! StepFailure) return errorMessage(failure);
  final where = '${failure.path}:${failure.anchor.startLine}:${failure.anchor.startCol}';
  final cause = failure.error;
  if (cause is CellMismatchError) {
    return [
      'Cell mismatch at $where — ${failure.stepText}',
      for (final cell in cause.cells)
        '  ${failure.path}:${cell.span.startLine}:${cell.span.startCol} | ${cell.label} — '
            'expected: ${cell.expected.text}, actual: ${cell.actual.text}'
            '${cell.difference == null ? '' : ' (${cell.difference!.summary})'}',
    ].join('\n');
  }
  return '${failure.message}\n  at $where — ${failure.stepText}';
}
