/// A source range. Offsets are UTF-16 code units (Dart's native string index,
/// and the unit every conformance golden uses); lines and columns are 1-based.
final class Span {
  const Span({
    required this.startOffset,
    required this.endOffset,
    required this.startLine,
    required this.startCol,
    required this.endLine,
    required this.endCol,
  });

  final int startOffset;
  final int endOffset;
  final int startLine;
  final int startCol;
  final int endLine;
  final int endCol;

  Map<String, Object?> toJson() => {
    'startOffset': startOffset,
    'endOffset': endOffset,
    'startLine': startLine,
    'startCol': startCol,
    'endLine': endLine,
    'endCol': endCol,
  };

  @override
  bool operator ==(Object other) =>
      other is Span &&
      other.startOffset == startOffset &&
      other.endOffset == endOffset &&
      other.startLine == startLine &&
      other.startCol == startCol &&
      other.endLine == endLine &&
      other.endCol == endCol;

  @override
  int get hashCode => Object.hash(startOffset, endOffset, startLine, startCol, endLine, endCol);

  @override
  String toString() => 'Span($startLine:$startCol-$endLine:$endCol, $startOffset..$endOffset)';
}

/// The offset at which each line of a source starts, ascending; entry 0 is
/// always 0. Built once per source so every span taken from it costs a binary
/// search instead of a walk from the first character.
typedef LineIndex = List<int>;

LineIndex lineIndex(String source) {
  final starts = <int>[0];
  for (var i = source.indexOf('\n'); i != -1; i = source.indexOf('\n', i + 1)) {
    starts.add(i + 1);
  }
  return starts;
}

Span spanAt(LineIndex lines, int startOffset, int endOffset) {
  final (startLine, startCol) = _lineCol(lines, startOffset);
  final (endLine, endCol) = _lineCol(lines, endOffset);
  return Span(
    startOffset: startOffset,
    endOffset: endOffset,
    startLine: startLine,
    startCol: startCol,
    endLine: endLine,
    endCol: endCol,
  );
}

/// One span from a source nobody has indexed.
Span spanFromOffsets(String source, int startOffset, int endOffset) =>
    spanAt(lineIndex(source), startOffset, endOffset);

// 1-based line and column of `offset`: the last line starting at or before it.
(int, int) _lineCol(LineIndex lines, int offset) {
  var lo = 0;
  var hi = lines.length - 1;
  while (lo < hi) {
    final mid = (lo + hi + 1) >> 1;
    if (lines[mid] <= offset) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return (lo + 1, (offset < 0 ? 0 : offset) - lines[lo] + 1);
}
