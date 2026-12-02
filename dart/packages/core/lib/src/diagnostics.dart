import 'span.dart';

enum Severity { error, warning }

final class Diagnostic {
  const Diagnostic({
    required this.severity,
    required this.code,
    required this.message,
    required this.span,
  });
  final Severity severity;

  /// One of `ambiguous-match`, `error-fence-without-step`, `drift`,
  /// `reference-not-found`, `reference-empty`, `reference-cycle`,
  /// `ambiguous-anchor`.
  final String code;
  final String message;
  final Span span;
}

final class Candidate {
  const Candidate(this.expression, this.sourceFile, this.sourceLine);
  final String expression;
  final String sourceFile;
  final int sourceLine;
}

Diagnostic ambiguousMatch({
  required String text,
  required Span span,
  required List<Candidate> candidates,
}) {
  final lines = candidates
      .map((c) => "  '${c.expression}'    at ${c.sourceFile}:${c.sourceLine}")
      .join('\n');
  return Diagnostic(
    severity: Severity.error,
    code: 'ambiguous-match',
    message: 'Ambiguous step: "$text"\nMatched by:\n$lines',
    span: span,
  );
}

/// A paragraph the baseline recorded as an example no longer matches any step.
Diagnostic driftDetected({required String name, required Span span}) => Diagnostic(
  severity: Severity.error,
  code: 'drift',
  message:
      'This paragraph was an example and no longer matches any step (drift): "$name".\n'
      'Fix the step so it matches again, or accept it as prose (run in update mode).',
  span: span,
);

/// An `error` fence declares its example expected-to-fail, but the example has
/// no runnable step to produce that failure.
Diagnostic errorFenceWithoutStep({required Span span}) => Diagnostic(
  severity: Severity.error,
  code: 'error-fence-without-step',
  message:
      'This `error` fence marks the example as expected-to-fail, but the example has no step to run.',
  span: span,
);

/// A reference block (ADR 0016) points at an oath the workspace does not hold.
Diagnostic referenceNotFound({required String text, required String path, required Span span}) =>
    Diagnostic(
      severity: Severity.error,
      code: 'reference-not-found',
      message:
          'Reference to "$text" points at "$path", which is not an oath in this '
          'workspace.\nCheck the path, and that the file is matched by the `docs` globs in '
          'varar.config.json.',
      span: span,
    );

/// The referenced document exists but the section contributes no steps.
Diagnostic referenceEmpty({
  required String text,
  required String path,
  required String slug,
  required Span span,
}) {
  final where = slug == '' ? path : '$path#$slug';
  return Diagnostic(
    severity: Severity.error,
    code: 'reference-empty',
    message:
        'Reference to "$text" resolves to "$where", which contributes no steps.\n'
        'Check the heading the anchor names, and that its section contains a matching paragraph.',
    span: span,
  );
}

/// A reference chain that reaches a section already on it.
Diagnostic referenceCycle({required List<String> chain, required Span span}) => Diagnostic(
  severity: Severity.error,
  code: 'reference-cycle',
  message: 'Reference cycle: ${chain.join(' → ')}.',
  span: span,
);

/// The anchor a reference names belongs to more than one heading.
Diagnostic ambiguousAnchor({
  required String text,
  required String path,
  required String slug,
  required List<int> headingLines,
  required Span span,
}) => Diagnostic(
  severity: Severity.error,
  code: 'ambiguous-anchor',
  message:
      'Reference to "$text" is ambiguous: "$path" has '
      '${headingLines.length} headings with the anchor "#$slug" '
      '(lines ${headingLines.join(', ')}).\n'
      'Rename the headings so each has an anchor of its own.',
  span: span,
);
