import 'span.dart';

/// Split a `| a | b |` table row into trimmed cells and the source span of each
/// cell's trimmed text. `lineStart` is the row's start offset in the source
/// `lineStarts` indexes.
({List<String> cells, List<Span> cellSpans}) parseRowCells(
  String text,
  int lineStart,
  LineIndex lineStarts,
) {
  final first = text.indexOf('|');
  final last = text.lastIndexOf('|');
  if (first < 0 || last <= first) return (cells: <String>[], cellSpans: <Span>[]);
  final inner = text.substring(first + 1, last);
  final innerStart = first + 1;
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
