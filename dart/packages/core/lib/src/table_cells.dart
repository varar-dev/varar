import 'span.dart';

/// Split a `| a | b |` table row into trimmed cells and the source span of each
/// cell's trimmed text. The outer pipes and any indentation are optional, per
/// GFM. `lineStart` is the row's start offset in the source `lineStarts` indexes.
({List<String> cells, List<Span> cellSpans}) parseRowCells(
  String text,
  int lineStart,
  LineIndex lineStarts,
) {
  final (inner, innerStart) = _innerRow(text);
  final cells = <String>[];
  final cellSpans = <Span>[];
  var cursor = 0;
  for (final seg in inner.split('|')) {
    final trimmed = seg.trim();
    final leading = seg.length - seg.trimLeft().length;
    final absStart = lineStart + innerStart + cursor + leading;
    cells.add(trimmed);
    cellSpans.add(spanAt(lineStarts, absStart, absStart + trimmed.length));
    cursor += seg.length + 1; // +1 for the `|` delimiter
  }
  return (cells: cells, cellSpans: cellSpans);
}

/// The number of cells [parseRowCells] finds in [text].
int columnCount(String text) => _innerRow(text).$1.split('|').length;

/// The row without its indentation and without the one outer pipe each end may
/// have, and the offset it starts at.
(String, int) _innerRow(String text) {
  final indent = text.length - text.trimLeft().length;
  final start = text.startsWith('|', indent) ? indent + 1 : indent;
  final inner = text.substring(start).trimRight();
  return (inner.endsWith('|') ? inner.substring(0, inner.length - 1) : inner, start);
}
