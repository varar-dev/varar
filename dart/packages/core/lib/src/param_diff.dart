import 'cell_diff.dart';
import 'deep_equal.dart';
import 'registry.dart';
import 'span.dart';

// One side of a parameter: the parameter type's `format` when it has one
// (document notation — the only rendering conformance can pin), else the
// shared chain, marked as a fallback. A throwing formatter falls through
// rather than masking the real mismatch.
Side _paramSide(Object? value, ParameterFormat? format) {
  if (format != null) {
    try {
      return Side(value: value, text: format(value));
    } catch (_) {
      // fall through to the generic rendering
    }
  }
  return Side(value: value, text: renderCellValue(value), fallback: true);
}

/// Compare a sensor's returned inline actuals against the values captured
/// from the document, and answer the ones that differ. The lists align 1:1;
/// the caller validates length first.
List<CellMismatch> compareParams(
  List<Object?> returned,
  List<Object?> expected,
  List<Span> paramSpans,
  List<String> sourceTexts,
  List<ParameterFormat?> formats,
) {
  final mismatches = <CellMismatch>[];
  for (var i = 0; i < expected.length; i++) {
    if (deepEqual(returned[i], expected[i])) continue;
    final format = i < formats.length ? formats[i] : null;
    final actual = _paramSide(returned[i], format);
    mismatches.add(
      CellMismatch(
        label: 'cell ${i + 1}',
        span: paramSpans[i],
        // The expected side is the oath's own text.
        expected:
            i < sourceTexts.length
                ? Side(value: expected[i], text: sourceTexts[i])
                : _paramSide(expected[i], format),
        actual: actual,
        // A text the type's `format` wrote is in the oath's notation (ADR 0024).
        replacement: actual.fallback ? null : actual.text,
      ),
    );
  }
  return mismatches;
}
