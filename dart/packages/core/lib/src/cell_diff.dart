import 'dart:convert';
import 'dart:typed_data';

import 'ast.dart';
import 'errors.dart';
import 'span.dart';

/// One checked column of one header-bound row.
final class RowCheck {
  const RowCheck({required this.column, required this.value, required this.span});
  final String column;
  final String value;
  final Span span;
}

/// One side of a comparison: what is there, and how the oath writes it.
///
/// [value] is what was compared. [text] is that value in the oath's notation:
/// on the expected side the text the oath has, on the actual side what the
/// oath would have to say for the comparison to pass. For a table cell the two
/// are the same string; for a parameter [value] is what the parameter type
/// parsed; for an image [value] is a file and [text] its path.
final class Side {
  const Side({required this.value, required this.text, this.fallback = false});
  final Object? value;
  final String text;

  /// True when [text] is a best-effort rendering of [value] (JSON) rather than
  /// the oath's notation: a parameter whose type has no `format`.
  final bool fallback;
}

/// A file the run produced and the shell is to write: where (relative to the
/// project root, decided by the core), what, and of what media type.
final class FileContent {
  const FileContent({required this.path, required this.mediaType, required this.bytes});
  final String path;
  final String mediaType;
  final Uint8List bytes;
}

/// How the two sides differ, when there is more to say than the two sides
/// themselves: a line for a person, and optionally a file that shows it (an
/// image with the differing pixels marked — ADR 0023).
final class Difference {
  const Difference({required this.summary, this.file});
  final String summary;
  final FileContent? file;
}

/// One CELL whose two sides differ. A cell is the atomic value a sensor checks
/// against the oath: a table cell, a header-bound row's cell, a value captured
/// from a paragraph by an expression parameter, a doc string, an image.
/// [label] names it (a header cell's text, `cell N` for an inline capture,
/// `doc string`, `image`); [span] is where it is in the oath.
final class CellMismatch {
  const CellMismatch({
    required this.label,
    required this.span,
    required this.expected,
    required this.actual,
    this.difference,
    this.replacement,
  });
  final String label;
  final Span span;
  final Side expected;
  final Side actual;
  final Difference? difference;

  /// The exact text that, put at [span], would make this cell pass (ADR 0024).
  /// Set only when the core knows it is in the oath's own notation: a table
  /// cell, a doc string's content, a parameter rendered by its type's
  /// `format`. Null for a fallback rendering, for an image (accepted by
  /// copying a file), and for a text the cell cannot hold.
  final String? replacement;

  /// The file the actual side is, when it is one (an image — ADR 0023).
  FileContent? get actualFile => switch (actual.value) {
    final FileContent file => file,
    _ => null,
  };

  /// `label: expected X but was Y`, and how they differ when that is known.
  String get message {
    final summary = difference?.summary;
    return '$label: expected ${expected.text} but was ${actual.text}'
        '${summary == null ? '' : ' ($summary)'}';
  }
}

final _lineBreak = RegExp(r'[\r\n]');
final _unescapedPipe = RegExp(r'(^|[^\\])\|');

/// Whether a table cell can hold this text as written: a cell reaches a step
/// trimmed, ends at an unescaped `|`, and is one line.
bool fitsTableCell(String text) =>
    text == text.trim() && !_lineBreak.hasMatch(text) && !_unescapedPipe.hasMatch(text);

/// A cell compared as text: both sides are the strings themselves.
CellMismatch textMismatch(String label, Span span, String expected, String actual) => CellMismatch(
  label: label,
  span: span,
  expected: Side(value: expected, text: expected),
  actual: Side(value: actual, text: actual),
  replacement: fitsTableCell(actual) ? actual : null,
);

/// A string as-is, any other primitive stringified, anything else as
/// best-effort JSON. The JSON fallback is port-native and deliberately outside
/// conformance — bundles that pin an object actual use `format`.
String renderCellValue(Object? value) {
  if (value is String) return value;
  if (value == null || value is num || value is bool) return '$value';
  try {
    return jsonEncode(value);
  } catch (_) {
    return '$value';
  }
}

/// Compare a row step's returned record against the row's cells, and answer
/// the cells that differ. Only columns present on `returned` are checked; the
/// rest are inputs.
List<CellMismatch> compareRow(Object? returned, List<RowCheck> checks) {
  if (returned == null) return const [];
  if (returned is! Map) {
    throw ReturnShapeError(
      'a header-bound row step must return a Map of column to value, got ${returned.runtimeType}',
    );
  }
  _checkRecordColumns(returned, [for (final c in checks) c.column], '');
  final mismatches = <CellMismatch>[];
  for (final check in checks) {
    if (!returned.containsKey(check.column)) continue;
    final actual = renderCellValue(returned[check.column]);
    if (actual != check.value) {
      mismatches.add(textMismatch(check.column, check.span, check.value, actual));
    }
  }
  return mismatches;
}

// A returned record checks only the columns it has (#114), so its keys must be
// columns of the table — a misspelt key would otherwise check nothing — and it
// must have at least one.
void _checkRecordColumns(Map<Object?, Object?> record, List<String> columns, String where) {
  for (final key in record.keys) {
    if (!columns.contains(key)) throw ReturnShapeError('${where}unknown column "$key"');
  }
  if (!columns.any(record.containsKey)) {
    throw ReturnShapeError('${where}returned no column of the table');
  }
}

/// Compare a whole-table step's returned table against the input table (the
/// header row is labels, never compared). `returned` is a list of lists (data
/// rows, positional — reproduces every column) or a list of maps keyed by
/// header cell (checks only the columns each has, #114). Cells compare as
/// exact strings; the answer is the cells that differ.
List<CellMismatch> compareTable(Object? returned, Table input) {
  if (returned == null) return const [];
  if (returned is! List) {
    throw ReturnShapeError('expected a table (list of rows), got ${returned.runtimeType}');
  }
  final columns = input.header.cells;
  final dataRows = input.rows;
  if (returned.length != dataRows.length) {
    throw ReturnShapeError('expected ${dataRows.length} row(s), got ${returned.length}');
  }
  final allLists = returned.every((r) => r is List);
  final allRecords = returned.every((r) => r is Map);
  if (!allLists && !allRecords) {
    throw ReturnShapeError('table rows must be all lists or all maps');
  }
  final diffs = <CellMismatch>[];
  for (var i = 0; i < dataRows.length; i++) {
    final row = dataRows[i];
    final ret = returned[i];
    if (ret is Map) _checkRecordColumns(ret, columns, 'row $i: ');
    if (ret is List && ret.length != columns.length) {
      throw ReturnShapeError('row $i: expected ${columns.length} column(s), got ${ret.length}');
    }
    for (var j = 0; j < columns.length; j++) {
      final column = columns[j];
      final Object? actualValue;
      if (ret is List) {
        actualValue = ret[j];
      } else {
        final record = ret as Map;
        if (!record.containsKey(column)) continue;
        actualValue = record[column];
      }
      final expected = j < row.cells.length ? row.cells[j] : '';
      final actual = renderCellValue(actualValue);
      if (actual != expected) {
        diffs.add(
          textMismatch(
            column,
            j < row.cellSpans.length ? row.cellSpans[j] : row.span,
            expected,
            actual,
          ),
        );
      }
    }
  }
  return diffs;
}
