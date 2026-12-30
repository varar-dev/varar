import 'cell_diff.dart';
import 'errors.dart';
import 'release.dart';
import 'result.dart';

/// A caught failure → the `ExampleResult.failure` payload. `fallbackLine` is
/// used when the failure never passed through a step.
ExampleFailure toFailure(Object error, String oathPath, int fallbackLine) {
  if (error is! StepFailure) {
    return ExampleFailure(line: fallbackLine, message: errorMessage(error), stack: '$error');
  }
  final cause = error.error;
  return ExampleFailure(
    line: error.anchor.startLine,
    message: error.message,
    stack: '$error\n${error.stackTrace}'.trimRight(),
    cells: [
      if (cause is CellMismatchError)
        for (final c in cause.cells) cellFailure(c),
    ],
    anchor: (error.anchor.startOffset, error.anchor.endOffset),
    docPath: error.docPath,
  );
}

/// What an example that threw reports in its run result: `failure` for what
/// failed in its steps, `releaseFailures` for what failed while releasing its
/// state (ADR 0021). An example whose steps passed and whose release threw has
/// only `releaseFailures`. A release error has no step, so its `line` is the
/// example's first line.
({ExampleFailure? failure, List<ExampleFailure> releaseFailures}) toExampleFailures(
  Object error,
  String oathPath,
  int firstLine,
) => (
  failure: error is ReleaseError ? null : toFailure(error, oathPath, firstLine),
  releaseFailures: [
    for (final r in readReleaseFailures(error))
      ExampleFailure(
        line: firstLine,
        message: r.message,
        stack: '${r.error}\n${r.stackTrace}'.trimRight(),
      ),
  ],
);

/// A mismatched cell as the run result has it (ADR 0023): the media type when
/// the actual side is a file — `actual` is then its path — and how the two
/// sides differ.
CellFailure cellFailure(CellMismatch c) {
  final difference = c.difference;
  return CellFailure(
    from: c.span.startOffset,
    to: c.span.endOffset,
    actual: c.actual.text,
    replacement: c.replacement,
    mediaType: c.actualFile?.mediaType,
    difference:
        difference == null
            ? null
            : CellDifference(
              summary: difference.summary,
              path: difference.file?.path,
              mediaType: difference.file?.mediaType,
            ),
  );
}

/// The files a failure produced (ADR 0023): each mismatched image's actual
/// side, and the picture of its difference when there is one. The shell writes
/// them, relative to the project root.
List<FileContent> producedFiles(Object? error) {
  final cause = error is StepFailure ? error.error : error;
  if (cause is! CellMismatchError) return const [];
  return [
    for (final c in cause.cells) ...[
      if (c.actualFile case final file?) file,
      if (c.difference?.file case final file?) file,
    ],
  ];
}
