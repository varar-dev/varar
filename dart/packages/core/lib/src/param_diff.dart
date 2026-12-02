import 'cell_diff.dart';
import 'deep_equal.dart';
import 'registry.dart';
import 'span.dart';

// Render one side of a parameter diff: the parameter type's `format` when it
// has one (document notation — the only rendering conformance can pin), then
// the shared chain. A throwing formatter falls through rather than masking the
// real mismatch.
(String, bool) _renderParamValue(Object? value, ParameterFormat? format) {
  if (format != null) {
    try {
      return (format(value), true);
    } catch (_) {
      // fall through to the generic rendering
    }
  }
  return (renderCellValue(value), false);
}

/// Compare a sensor's returned inline actuals against the values captured
/// from the document. The lists align 1:1; the caller validates length first.
List<CellDiff> compareParams(
  List<Object?> returned,
  List<Object?> expected,
  List<Span> paramSpans,
  List<String> sourceTexts,
  List<ParameterFormat?> formats,
) {
  final diffs = <CellDiff>[];
  for (var i = 0; i < expected.length; i++) {
    final format = i < formats.length ? formats[i] : null;
    final (actual, viaFormat) = _renderParamValue(returned[i], format);
    diffs.add(
      CellDiff(
        column: 'cell ${i + 1}',
        span: paramSpans[i],
        expected:
            i < sourceTexts.length ? sourceTexts[i] : _renderParamValue(expected[i], format).$1,
        actual: actual,
        ok: deepEqual(returned[i], expected[i]),
        expectedValue: expected[i],
        actualValue: returned[i],
        formatted: viaFormat,
      ),
    );
  }
  return diffs;
}
