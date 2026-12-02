import 'errors.dart';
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
        for (final c in cause.cells)
          if (!c.ok) CellFailure(from: c.span.startOffset, to: c.span.endOffset, actual: c.actual),
    ],
    anchor: (error.anchor.startOffset, error.anchor.endOffset),
    docPath: error.docPath,
  );
}
