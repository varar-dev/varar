import 'dart:convert';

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

/// The verdict for one comparison of one CELL — a table cell, a header-bound
/// row's cell, or a value captured from a paragraph by an expression
/// parameter. `column` labels the cell.
final class CellDiff {
  const CellDiff({
    required this.column,
    required this.span,
    required this.expected,
    required this.actual,
    required this.ok,
    this.expectedValue,
    this.actualValue,
    this.formatted = false,
  });
  final String column;
  final Span span;
  final String expected;
  final String actual;
  final bool ok;

  /// The raw pre-display values, present on the inline-parameter path. Never
  /// serialized into run results or conformance artifacts.
  final Object? expectedValue;
  final Object? actualValue;

  /// True when the parameter type's `format` rendered `actual`.
  final bool formatted;
}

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

/// Compare a row step's returned record against the row's cells. Only columns
/// present on `returned` are checked; the rest are inputs.
List<CellDiff> compareRow(Object? returned, List<RowCheck> checks) {
  if (returned == null) return const [];
  if (returned is! Map) {
    throw ReturnShapeError(
      'a header-bound row step must return a Map of column to value, got ${returned.runtimeType}',
    );
  }
  _checkRecordColumns(returned, [for (final c in checks) c.column], '');
  return [
    for (final check in checks)
      if (returned.containsKey(check.column))
        _cell(check.column, check.span, check.value, renderCellValue(returned[check.column])),
  ];
}

CellDiff _cell(String column, Span span, String expected, String actual) => CellDiff(
  column: column,
  span: span,
  expected: expected,
  actual: actual,
  ok: actual == expected,
);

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
/// exact strings.
List<CellDiff> compareTable(Object? returned, Table input) {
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
  final diffs = <CellDiff>[];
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
      diffs.add(
        _cell(
          column,
          j < row.cellSpans.length ? row.cellSpans[j] : row.span,
          j < row.cells.length ? row.cells[j] : '',
          renderCellValue(actualValue),
        ),
      );
    }
  }
  return diffs;
}
