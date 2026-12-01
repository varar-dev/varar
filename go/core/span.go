package core

import (
	"sort"
	"unicode/utf8"
)

// Span is a source range [StartOffset, EndOffset) in UTF-16 code units, with
// 1-based line/column at each end. Port of span.ts / Span.java.
type Span struct {
	StartOffset int
	EndOffset   int
	StartLine   int
	StartCol    int
	EndLine     int
	EndCol      int
}

// LineCol is a 1-based line/column position.
type LineCol struct {
	Line int
	Col  int
}

// sourceIndex is where a source's lines start and where its non-ASCII
// characters sit, found in one pass so that every later position lookup is a
// binary search. Walking the source from its first character for each span
// made parsing quadratic in the length of the oath (varar-dev/varar#130).
//
// Spans count UTF-16 code units; Go strings are UTF-8 bytes. Between two
// non-ASCII characters a byte is a UTF-16 unit, so recording each non-ASCII
// character's byte and UTF-16 position (and widths) is enough to convert either
// way. An ASCII source records none and converts by identity.
type sourceIndex struct {
	source string
	// u16Len is the source's length in UTF-16 code units (JS String.length).
	u16Len int
	// lineStarts holds the UTF-16 offset each line starts at; entry 0 is 0.
	lineStarts []int
	// The byte offset, UTF-16 offset, byte width and UTF-16 width of each
	// non-ASCII character (an invalid byte counts as one U+FFFD, as ranging
	// over the string does), ascending.
	wideBytes []int
	wideU16s  []int
	wideBW    []int
	wideUW    []int
}

// newSourceIndex indexes source in one pass.
func newSourceIndex(source string) *sourceIndex {
	idx := &sourceIndex{source: source, lineStarts: []int{0}}
	u16 := 0
	for i := 0; i < len(source); {
		b := source[i]
		if b < utf8.RuneSelf {
			if b == '\n' {
				idx.lineStarts = append(idx.lineStarts, u16+1)
			}
			i++
			u16++
			continue
		}
		r, size := utf8.DecodeRuneInString(source[i:])
		w := utf16RuneLen(r)
		idx.wideBytes = append(idx.wideBytes, i)
		idx.wideU16s = append(idx.wideU16s, u16)
		idx.wideBW = append(idx.wideBW, size)
		idx.wideUW = append(idx.wideUW, w)
		i += size
		u16 += w
	}
	idx.u16Len = u16
	return idx
}

// u16At is the UTF-16 offset of byteIdx (a rune boundary) — utf16Index
// without the walk.
func (idx *sourceIndex) u16At(byteIdx int) int {
	k := sort.SearchInts(idx.wideBytes, byteIdx) // non-ASCII characters before byteIdx
	if k == 0 {
		return byteIdx
	}
	last := k - 1
	return idx.wideU16s[last] + idx.wideUW[last] + (byteIdx - idx.wideBytes[last] - idx.wideBW[last])
}

// byteAt is the byte index of UTF-16 offset u16 — byteIndex without the walk:
// the first character starting at or after u16, so an offset between the two
// halves of a surrogate pair rounds up past the character, and one beyond the
// end is the end.
func (idx *sourceIndex) byteAt(u16 int) int {
	if u16 <= 0 {
		return 0
	}
	k := sort.SearchInts(idx.wideU16s, u16) // non-ASCII characters starting before u16
	if k == 0 {
		return min(u16, len(idx.source))
	}
	last := k - 1
	endU16 := idx.wideU16s[last] + idx.wideUW[last]
	endByte := idx.wideBytes[last] + idx.wideBW[last]
	if u16 <= endU16 {
		return endByte
	}
	return min(endByte+(u16-endU16), len(idx.source))
}

// sliceAt is utf16Slice over the indexed source.
func (idx *sourceIndex) sliceAt(startU16, endU16 int) string {
	return idx.source[idx.byteAt(startU16):idx.byteAt(endU16)]
}

// lineColAt is the 1-based (line, col) at UTF-16 offset offset. Like the JS
// charAt walk it replaces, col counts UTF-16 units (an astral character
// advances it by 2, and an offset between a surrogate pair's halves is not
// rounded), and an offset past the end is the end.
func (idx *sourceIndex) lineColAt(offset int) LineCol {
	offset = max(0, min(offset, idx.u16Len))
	line := sort.SearchInts(idx.lineStarts, offset+1) // line starts at or before offset
	return LineCol{Line: line, Col: offset - idx.lineStarts[line-1] + 1}
}

// spanAt computes a Span for [startOffset, endOffset) (UTF-16 offsets) into the
// indexed source.
func (idx *sourceIndex) spanAt(startOffset, endOffset int) Span {
	start := idx.lineColAt(startOffset)
	end := idx.lineColAt(endOffset)
	return Span{
		StartOffset: startOffset,
		EndOffset:   endOffset,
		StartLine:   start.Line,
		StartCol:    start.Col,
		EndLine:     end.Line,
		EndCol:      end.Col,
	}
}

// spanFromOffsets computes a Span for [startOffset, endOffset) (UTF-16 offsets)
// into source. It indexes source for the one call: anything taking several
// spans from one source builds a sourceIndex once and uses spanAt.
func spanFromOffsets(source string, startOffset, endOffset int) Span {
	return newSourceIndex(source).spanAt(startOffset, endOffset)
}

// lineCol computes the 1-based (line, col) at offset (a UTF-16 code-unit index)
// into source. See sourceIndex.lineColAt.
func lineCol(source string, offset int) LineCol {
	return newSourceIndex(source).lineColAt(offset)
}
