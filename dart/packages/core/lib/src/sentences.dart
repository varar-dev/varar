/// One sentence of a block's text, as the matcher sees it.
///
/// A soft line break (a plain newline inside a paragraph, which Markdown
/// renders as a space) is not a boundary: the line break and the spaces around
/// it read as one space in [text], so a step expression can span a wrapped
/// line. Only a hard line break ends a sentence (see [splitSentences]). Because
/// collapsing a line break changes the text's length, [offsets] maps a position
/// in [text] back to the block text: use [blockOffset].
final class Sentence {
  const Sentence(this.text, this.startOffset, this.endOffset, this.offsets);
  final String text;

  /// Where the sentence starts and ends in the block text.
  final int startOffset;
  final int endOffset;

  /// Where each stretch of [text] starts in the block text, in order. The
  /// first entry is always `(textOffset: 0, blockOffset: startOffset)`; every
  /// soft line break adds one after the space it became.
  final List<SentenceOffset> offsets;
}

typedef SentenceOffset = ({int textOffset, int blockOffset});

const _abbreviations = ['e.g.', 'i.e.', 'etc.', 'cf.', 'vs.'];

// A soft line break and the spaces or tabs around it: one space in a sentence.
final _softBreak = RegExp(r'[ \t]*\n[ \t]*');

/// Splits a block's text into sentences on `.`, `!` and `?` (with the guards
/// below) and on hard line breaks: a line ending in a backslash or in two or
/// more spaces (CommonMark's hard line break), or followed by a blank line.
/// Any other newline is a soft line break and stays inside the sentence.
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
    final terminator = ch == 0x2e || ch == 0x21 || ch == 0x3f;
    if ((terminator && !(ch == 0x2e && _isInsideNumberOrAbbrev(text, i))) ||
        _isHardBreak(text, i)) {
      // A terminator belongs to its sentence; a hard break's backslash is markup.
      final end =
          terminator
              ? i + 1
              : (i > 0 && text.codeUnitAt(i - 1) == 0x5c)
              ? i - 1
              : i;
      _pushSegment(out, text, segmentStart, end);
      if (terminator) i++;
      // Skip following whitespace so the next sentence starts at its first
      // content character.
      while (i < text.length && _isSpace(text.codeUnitAt(i))) {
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

/// Where [textOffset] (a position in `sentence.text`) is in the block text.
int blockOffset(Sentence sentence, int textOffset) {
  var at =
      sentence.offsets.isEmpty
          ? (textOffset: 0, blockOffset: sentence.startOffset)
          : sentence.offsets.first;
  for (final o in sentence.offsets) {
    if (o.textOffset > textOffset) break;
    at = o;
  }
  return at.blockOffset + (textOffset - at.textOffset);
}

/// The text of a block-text range as a sentence reads it: soft line breaks,
/// and the spaces around them, as one space.
String collapseSoftBreaks(String text) => text.replaceAll(_softBreak, ' ');

// A newline that ends a sentence: after a backslash, after two or more
// spaces, or before a blank line (or the end of the text).
bool _isHardBreak(String text, int i) {
  if (text.codeUnitAt(i) != 0x0a) return false;
  if (i >= 1 && text.codeUnitAt(i - 1) == 0x5c) return true;
  if (i >= 2 && text.codeUnitAt(i - 1) == 0x20 && text.codeUnitAt(i - 2) == 0x20) return true;
  var j = i + 1;
  while (j < text.length && (text.codeUnitAt(j) == 0x20 || text.codeUnitAt(j) == 0x09)) {
    j++;
  }
  return j >= text.length || text.codeUnitAt(j) == 0x0a;
}

bool _isSpace(int c) => c == 0x20 || c == 0x09 || c == 0x0a;

void _pushSegment(List<Sentence> out, String text, int start, int end) {
  if (end <= start) return;
  final raw = text.substring(start, end);
  final trimmed = raw.trim();
  if (trimmed.isEmpty) return;
  final startOffset = start + (raw.length - raw.trimLeft().length);
  final offsets = <SentenceOffset>[(textOffset: 0, blockOffset: startOffset)];
  final sentence = StringBuffer();
  var last = 0;
  for (final m in _softBreak.allMatches(trimmed)) {
    sentence
      ..write(trimmed.substring(last, m.start))
      ..write(' ');
    last = m.end;
    offsets.add((textOffset: sentence.length, blockOffset: startOffset + last));
  }
  sentence.write(trimmed.substring(last));
  out.add(
    Sentence(
      sentence.toString(),
      startOffset,
      startOffset + trimmed.length,
      List.unmodifiable(offsets),
    ),
  );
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
