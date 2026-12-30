import 'ast.dart';
import 'span.dart';
import 'table_cells.dart';

// A scanned source line with the offsets needed to materialize spans.
final class _RawLine {
  const _RawLine(this.text, this.startOffset, this.endOffset);
  final String text;
  final int startOffset;
  final int endOffset;
}

List<Block> scan(String source, [LineIndex? lineStarts]) {
  final starts = lineStarts ?? lineIndex(source);
  final blocks = <Block>[];
  final lines = _splitLines(source);

  var i = 0;
  while (i < lines.length) {
    final line = lines[i];
    if (line.text.trim().isEmpty) {
      i++;
      continue;
    }
    final fence = _tryFence(source, starts, lines, i);
    if (fence != null) {
      blocks.add(fence.$1);
      i = fence.$2;
      continue;
    }
    final comment = _tryComment(source, starts, lines, i);
    if (comment != null) {
      blocks.add(comment.$1);
      i = comment.$2;
      continue;
    }
    final table = _tryTable(starts, lines, i);
    if (table != null) {
      blocks.add(table.$1);
      i = table.$2;
      continue;
    }
    final thematic = _tryThematic(starts, line);
    if (thematic != null) {
      blocks.add(thematic);
      i++;
      continue;
    }
    final quote = _tryBlockquote(starts, lines, i);
    if (quote != null) {
      blocks.add(quote.$1);
      i = quote.$2;
      continue;
    }
    final heading = _tryHeading(starts, line);
    if (heading != null) {
      blocks.add(heading);
      i++;
      continue;
    }
    final listItem = _tryListItem(starts, line);
    if (listItem != null) {
      blocks.add(listItem);
      i++;
      continue;
    }
    final (paragraph, next) = _consumeParagraph(source, starts, lines, i);
    blocks.add(_imageOf(starts, paragraph) ?? paragraph);
    i = next;
  }
  return blocks;
}

// ADR 0023: a paragraph that is nothing but one image. The destination has no
// whitespace or parentheses (or sits in `<…>`); the optional title is in double
// or single quotes. A paragraph with anything else in it stays a paragraph.
final _imageRe = RegExp(
  r"""^!\[([^\]]*)\]\(\s*(<[^<>]*>|[^\s()<>]+)(?:\s+(?:"([^"]*)"|'([^']*)'))?\s*\)$""",
);

Image? _imageOf(LineIndex lineStarts, Block paragraph) {
  if (paragraph is! Paragraph) return null;
  final text = paragraph.text.trim();
  final m = _imageRe.firstMatch(text);
  if (m == null) return null;
  final written = m.group(2) ?? '';
  final bracketed = written.startsWith('<');
  final target = bracketed ? written.substring(1, written.length - 1) : written;
  // `![` + alt + `](` come before the destination, so a search from there
  // cannot land on the same text inside the alt.
  final alt = m.group(1) ?? '';
  final start =
      paragraph.span.startOffset +
      paragraph.text.indexOf(text) +
      text.indexOf(written, alt.length + 4) +
      (bracketed ? 1 : 0);
  return Image(
    span: paragraph.span,
    alt: alt,
    target: target,
    targetSpan: spanAt(lineStarts, start, start + target.length),
    title: m.group(3) ?? m.group(4),
  );
}

List<_RawLine> _splitLines(String source) {
  final out = <_RawLine>[];
  var start = 0;
  for (var i = 0; i < source.length; i++) {
    if (source.codeUnitAt(i) == 0x0a) {
      out.add(_RawLine(source.substring(start, i), start, i));
      start = i + 1;
    }
  }
  out.add(_RawLine(source.substring(start), start, source.length));
  return out;
}

final _thematicRe = RegExp(r'^\s*([-*_])(\s*\1){2,}\s*$');
final _ulRe = RegExp(r'^(\s*)([-*+])\s+(.*)$');
final _olRe = RegExp(r'^(\s*)(\d+)([.)])\s+(.*)$');
final _bqRe = RegExp(r'^>\s?(.*)$');
final _headingRe = RegExp(r'^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$');
final _headingStartRe = RegExp(r'^#{1,6}\s+');
final _fenceRe = RegExp(r'^(`{3,})\s*(\S*)\s*$');
final _rowRe = RegExp(r'^\|(.+)\|\s*$');
final _delimRe = RegExp(r'^\|\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|\s*$');

Block? _tryThematic(LineIndex lineStarts, _RawLine line) {
  if (!_thematicRe.hasMatch(line.text)) return null;
  return ThematicBreak(span: spanAt(lineStarts, line.startOffset, line.endOffset));
}

Block? _tryHeading(LineIndex lineStarts, _RawLine line) {
  final m = _headingRe.firstMatch(line.text);
  if (m == null) return null;
  return Heading(
    level: (m.group(1) ?? '').length,
    text: (m.group(2) ?? '').trim(),
    span: spanAt(lineStarts, line.startOffset, line.endOffset),
  );
}

Block? _tryListItem(LineIndex lineStarts, _RawLine line) {
  final ul = _ulRe.firstMatch(line.text);
  if (ul != null) {
    final text = ul.group(3) ?? '';
    final markerStart = line.startOffset + (ul.group(1) ?? '').length;
    final markerEnd = markerStart + (ul.group(2) ?? '').length;
    final textStart = line.startOffset + line.text.indexOf(text);
    return ListItem(
      ordered: false,
      text: text,
      span: spanAt(lineStarts, line.startOffset, line.endOffset),
      segmentMap: [SegmentOffset(textOffset: 0, sourceOffset: textStart)],
      markerSpan: spanAt(lineStarts, markerStart, markerEnd),
    );
  }
  final ol = _olRe.firstMatch(line.text);
  if (ol != null) {
    final text = ol.group(4) ?? '';
    final markerStart = line.startOffset + (ol.group(1) ?? '').length;
    final markerEnd = markerStart + (ol.group(2) ?? '').length + (ol.group(3) ?? '').length;
    final textStart = line.startOffset + line.text.indexOf(text);
    return ListItem(
      ordered: true,
      text: text,
      span: spanAt(lineStarts, line.startOffset, line.endOffset),
      segmentMap: [SegmentOffset(textOffset: 0, sourceOffset: textStart)],
      markerSpan: spanAt(lineStarts, markerStart, markerEnd),
    );
  }
  return null;
}

(Block, int)? _tryBlockquote(LineIndex lineStarts, List<_RawLine> lines, int startIdx) {
  final first = lines[startIdx];
  final m = _bqRe.firstMatch(first.text);
  if (m == null) return null;

  // Each quoted line drops its `> ` prefix — block structure, not text — so the
  // joined text needs one segment entry per line to map back to source.
  final firstSegment = m.group(1) ?? '';
  final segments = <String>[firstSegment];
  final segmentMap = <SegmentOffset>[
    SegmentOffset(
      textOffset: 0,
      sourceOffset: first.startOffset + first.text.indexOf(firstSegment),
    ),
  ];
  var joinedTextOffset = firstSegment.length;

  var i = startIdx + 1;
  var endOffset = first.endOffset;
  while (i < lines.length) {
    final ln = lines[i];
    final next = _bqRe.firstMatch(ln.text);
    if (next == null) break;
    final segment = next.group(1) ?? '';
    joinedTextOffset += 1; // newline separator
    segmentMap.add(
      SegmentOffset(
        textOffset: joinedTextOffset,
        sourceOffset: ln.startOffset + ln.text.indexOf(segment),
      ),
    );
    segments.add(segment);
    joinedTextOffset += segment.length;
    endOffset = ln.endOffset;
    i++;
  }
  return (
    Blockquote(
      text: segments.join('\n'),
      span: spanAt(lineStarts, first.startOffset, endOffset),
      segmentMap: segmentMap,
    ),
    i,
  );
}

(Block, int) _consumeParagraph(
  String source,
  LineIndex lineStarts,
  List<_RawLine> lines,
  int startIdx,
) {
  final first = lines[startIdx];
  var endIdx = startIdx;
  while (endIdx + 1 < lines.length) {
    final candidate = lines[endIdx + 1].text;
    if (candidate.trim().isEmpty) break;
    if (_headingStartRe.hasMatch(candidate)) break;
    if (_ulRe.hasMatch(candidate)) break;
    if (_olRe.hasMatch(candidate)) break;
    if (_bqRe.hasMatch(candidate)) break;
    if (_fenceRe.hasMatch(candidate)) break;
    if (_rowRe.hasMatch(candidate)) break;
    if (_thematicRe.hasMatch(candidate)) break;
    if (_commentRe.hasMatch(candidate)) break;
    endIdx++;
  }
  final startOffset = first.startOffset;
  final endOffset = lines[endIdx].endOffset;
  return (
    Paragraph(
      text: source.substring(startOffset, endOffset),
      span: spanAt(lineStarts, startOffset, endOffset),
      segmentMap: [SegmentOffset(textOffset: 0, sourceOffset: startOffset)],
    ),
    endIdx + 1,
  );
}

// ADR 0020: an HTML comment block, as CommonMark has it — it opens on a line
// starting with `<!--` (up to three spaces in), may interrupt a paragraph, and
// ends on the line holding `-->` (the end of the source when none does).
final _commentRe = RegExp(r'^ {0,3}<!--');

(Block, int)? _tryComment(String source, LineIndex lineStarts, List<_RawLine> lines, int startIdx) {
  final start = lines[startIdx];
  if (!_commentRe.hasMatch(start.text)) return null;
  final open = start.startOffset + start.text.indexOf('<!--') + 4;
  var i = startIdx;
  var close = -1;
  while (i < lines.length) {
    final ln = lines[i];
    final from = i == startIdx ? open - ln.startOffset : 0;
    final at = ln.text.indexOf('-->', from);
    if (at >= 0) {
      close = ln.startOffset + at;
      break;
    }
    i++;
  }
  final last = lines[i < lines.length ? i : lines.length - 1];
  // Anything after `-->` on its line still belongs to the block; it makes the
  // content more than tags, so the text keeps it.
  final text =
      close >= 0
          ? source.substring(open, close) + source.substring(close + 3, last.endOffset)
          : source.substring(open, last.endOffset);
  return (Comment(text: text, span: spanAt(lineStarts, start.startOffset, last.endOffset)), i + 1);
}

(Block, int)? _tryFence(String source, LineIndex lineStarts, List<_RawLine> lines, int startIdx) {
  final start = lines[startIdx];
  final open = _fenceRe.firstMatch(start.text);
  if (open == null) return null;
  final fenceMarker = open.group(1) ?? '';
  final info = (open.group(2) ?? '').trim();
  var i = startIdx + 1;
  int? bodyStart;
  int? bodyEnd;
  var endOffset = start.endOffset;
  while (i < lines.length) {
    final ln = lines[i];
    final close = _fenceRe.firstMatch(ln.text);
    if (close != null && (close.group(1) ?? '').length >= fenceMarker.length) {
      endOffset = ln.endOffset;
      break;
    }
    bodyStart ??= ln.startOffset;
    bodyEnd = ln.endOffset + 1; // include the newline that ends the line
    i++;
  }
  // An unterminated fence's last line has no newline to include: the span
  // keeps the reference's offset, the text is clamped to what exists.
  final body =
      bodyStart != null && bodyEnd != null
          ? source.substring(bodyStart, bodyEnd > source.length ? source.length : bodyEnd)
          : '';
  return (
    Fence(
      info: info,
      body: body,
      bodySpan: spanAt(lineStarts, bodyStart ?? start.endOffset, bodyEnd ?? start.endOffset),
      span: spanAt(lineStarts, start.startOffset, endOffset),
    ),
    i + 1,
  );
}

(Block, int)? _tryTable(LineIndex lineStarts, List<_RawLine> lines, int startIdx) {
  if (startIdx + 1 >= lines.length) return null;
  final headerLine = lines[startIdx];
  final delimLine = lines[startIdx + 1];
  if (!_rowRe.hasMatch(headerLine.text)) return null;
  if (!_delimRe.hasMatch(delimLine.text)) return null;
  Row rowOf(_RawLine ln) {
    final parsed = parseRowCells(ln.text, ln.startOffset, lineStarts);
    return Row(
      cells: parsed.cells,
      cellSpans: parsed.cellSpans,
      span: spanAt(lineStarts, ln.startOffset, ln.endOffset),
    );
  }

  final header = rowOf(headerLine);
  final rows = <Row>[];
  var i = startIdx + 2;
  while (i < lines.length) {
    final ln = lines[i];
    if (!_rowRe.hasMatch(ln.text)) break;
    rows.add(rowOf(ln));
    i++;
  }
  final endOffset = rows.isNotEmpty ? rows.last.span.endOffset : delimLine.endOffset;
  return (
    Table(span: spanAt(lineStarts, headerLine.startOffset, endOffset), header: header, rows: rows),
    i,
  );
}
