import 'dart:convert';

import 'cell_diff.dart';
import 'errors.dart';
import 'span.dart';

/// The label a doc-string cell carries in a [CellMismatch].
const docStringLabel = 'doc string';

/// Compare a doc-string step's returned string against the fence body. A doc
/// string is ONE CELL, compared whole — exact equality, the body's trailing
/// newline included. `expected`/`actual` are JSON-quoted so a whitespace-only
/// difference stays visible.
CellMismatch? compareDocString(Object? returned, String content, Span span) {
  if (returned == null) return null;
  if (returned is! String) {
    throw ReturnShapeError('expected a doc string (String), got ${returned.runtimeType}');
  }
  if (returned == content) return null;
  return CellMismatch(
    label: docStringLabel,
    span: span,
    expected: Side(value: content, text: jsonEncode(content)),
    actual: Side(value: returned, text: jsonEncode(returned)),
  );
}
