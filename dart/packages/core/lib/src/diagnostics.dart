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
  /// `ambiguous-anchor`, `tag-attaches-to-nothing`, `tag-merges-into-example`,
  /// `oath-without-examples`, `example-without-sensor`.
  final String code;
  final String message;
  final Span span;
}

/// How loudly a configurable diagnostic is reported: not at all, as a warning
/// (authoring tools show it, a run ignores it), or as an error (a run fails on
/// it, as on any plan error).
enum DiagnosticLevel { off, warn, error }

/// The level of each configurable diagnostic, by code: the `diagnostics` object
/// of varar.config.json. Sparse — a code left out has its default level.
typedef DiagnosticLevels = Map<String, DiagnosticLevel>;

/// The codes `diagnostics` may name, and the level each has when left out.
const defaultDiagnosticLevels = <String, DiagnosticLevel>{
  'example-without-sensor': DiagnosticLevel.warn,
};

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

/// An oath that plans no example (#220). A file the `docs` globs match is
/// declared an oath, so one in which nothing runs is a mistake: an oath written
/// ahead of its steps, or a document that is not an oath at all. Not reported
/// when a reference runs the oath's paragraphs elsewhere, or when another error
/// already explains why nothing was planned.
Diagnostic oathWithoutExamples({required Span span}) => Diagnostic(
  severity: Severity.error,
  code: 'oath-without-examples',
  message:
      'This oath has no example: no sentence in it matches a step. Write the steps, or leave the file out of the `docs` globs in varar.config.json.',
  span: span,
);

/// An example in which every step is a stimulus (#220). It checks nothing but
/// that its steps don't throw; usually the sentence that states the outcome
/// matches no step, so it is prose and the example passes while asserting less
/// than it says. A warning or an error, as varar.config.json's `diagnostics`
/// says (a warning when it says nothing).
Diagnostic exampleWithoutSensor({required Span span, required Severity severity}) => Diagnostic(
  severity: severity,
  code: 'example-without-sensor',
  message:
      "This example has no sensor, so it checks nothing but that its steps don't throw. Write a sensor for the outcome it describes.",
  span: span,
);

/// A tag comment (ADR 0020) whose next block is not a heading or a paragraph
/// that belongs to an example: it tags nothing. An error, because a selection
/// by tag would quietly shrink by the examples its author meant to tag.
Diagnostic tagAttachesToNothing({required Span span}) => Diagnostic(
  severity: Severity.error,
  code: 'tag-attaches-to-nothing',
  message:
      'This tag comment tags nothing: put it directly above a heading, or above a paragraph that is an example.',
  span: span,
);

/// A tag comment above a paragraph that joins the example already open — a
/// comment is not a delimiter, so the two paragraphs are one example. The tags
/// still apply to that whole example; the author most likely forgot a `---`.
Diagnostic tagMergesIntoExample({required Span span}) => Diagnostic(
  severity: Severity.warning,
  code: 'tag-merges-into-example',
  message:
      'This tag comment is above a paragraph that continues the example before it, so it tags that whole example. Add a `---` or a heading above the comment to start a new example.',
  span: span,
);

/// A tag comment above a heading whose section, subsections included, holds no
/// example. It tags nothing just as one above prose does, and gets the same
/// code: the section was declared to hold examples and none of its paragraphs
/// runs (#220).
Diagnostic tagCoversNoExample({required Span span}) => Diagnostic(
  severity: Severity.error,
  code: 'tag-attaches-to-nothing',
  message: 'This tag comment tags nothing: there is no example in what it covers.',
  span: span,
);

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
