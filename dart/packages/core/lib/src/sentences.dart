final class Sentence {
  const Sentence(this.text, this.startOffset, this.endOffset);
  final String text;
  final int startOffset;
  final int endOffset;
}

const _abbreviations = ['e.g.', 'i.e.', 'etc.', 'cf.', 'vs.'];

List<Sentence> splitSentences(String text) {
  final out = <Sentence>[];
  var i = 0;
  var segmentStart = 0;
  final skip = List<bool>.filled(text.length, false);

  // Mark backtick code spans and double-quoted strings as no-split zones, so a
  // terminator inside `"Hello, world!"` does not break up a sentence the
  // matcher needs as a whole {string} token.
  for (var j = 0; j < text.length; j++) {
    final c = text.codeUnitAt(j);
    if (c == 0x60 || c == 0x22) {
      final close = text.indexOf(c == 0x60 ? '`' : '"', j + 1);
      if (close == -1) break;
      for (var k = j; k <= close; k++) {
        skip[k] = true;
      }
      j = close;
    }
  }

  while (i < text.length) {
    if (skip[i]) {
      i++;
      continue;
    }
    final ch = text.codeUnitAt(i);
    if (ch == 0x0a || ch == 0x2e || ch == 0x21 || ch == 0x3f) {
      if (ch == 0x2e && _isInsideNumberOrAbbrev(text, i)) {
        i++;
        continue;
      }
      final end = i + 1;
      _pushSegment(out, text, segmentStart, end);
      i = end;
      // Skip following whitespace so the next sentence starts at its first
      // content character.
      while (i < text.length && (text.codeUnitAt(i) == 0x20 || text.codeUnitAt(i) == 0x0a)) {
        i++;
      }
      segmentStart = i;
      continue;
    }
    i++;
  }
  _pushSegment(out, text, segmentStart, text.length);
  return out;
}

void _pushSegment(List<Sentence> out, String text, int start, int end) {
  if (end <= start) return;
  final raw = text.substring(start, end);
  final slice = raw.trim();
  if (slice.isEmpty) return;
  final trimmedStart = start + (raw.length - raw.trimLeft().length);
  out.add(Sentence(slice, trimmedStart, trimmedStart + slice.length));
}

bool _isInsideNumberOrAbbrev(String text, int dotPos) {
  final prev = dotPos - 1 >= 0 ? text.codeUnitAt(dotPos - 1) : -1;
  final next = dotPos + 1 < text.length ? text.codeUnitAt(dotPos + 1) : -1;
  if (prev >= 0x30 && prev <= 0x39 && next >= 0x30 && next <= 0x39) return true;
  for (final abbrev in _abbreviations) {
    final from = dotPos + 1 - abbrev.length;
    if (text.substring(from < 0 ? 0 : from, dotPos + 1) == abbrev) return true;
  }
  // A lowercase letter following → likely intra-word.
  return next >= 0x61 && next <= 0x7a;
}
