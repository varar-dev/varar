package core

import (
	"testing"
	"unicode/utf16"
)

// The definitions the source index must agree with: walk from the first
// character. Every span cost a walk like this until parsing a long oath took
// seconds (varar-dev/varar#130); the index answers the same questions by binary
// search. byteIndex and utf16Index in offsets.go are still such walks.

// walkLineCol is lineCol as it was: per UTF-16 code unit, exactly like the JS
// charAt loop.
func walkLineCol(source string, offset int) LineCol {
	units := utf16.Encode([]rune(source))
	line, col := 1, 1
	for i, u := range units {
		if i >= offset {
			break
		}
		if u == '\n' {
			line++
			col = 1
		} else {
			col++
		}
	}
	return LineCol{Line: line, Col: col}
}

var indexedSources = []string{
	"",
	"plain ascii\nwith two lines\n",
	"\n\nleading newlines\n\n",
	"café crème\nà la carte\n",
	"emoji 😀 here\n😀😀\nend 😀",
	"mixed é😀ü\n\n— dash 💡 bulb\nlast",
	"no trailing newline 😀",
	"bad \xff byte\nand \xe2\x82 truncated",
}

func TestSourceIndexLineColMatchesTheWalkAtEveryOffset(t *testing.T) {
	for _, source := range indexedSources {
		idx := newSourceIndex(source)
		total := len(utf16.Encode([]rune(source)))
		if idx.u16Len != total {
			t.Fatalf("%q: u16Len %d, want %d", source, idx.u16Len, total)
		}
		// Out of range on both sides, and every offset in between — including
		// the ones between a surrogate pair's halves.
		for offset := -2; offset <= total+2; offset++ {
			if got, want := idx.lineColAt(offset), walkLineCol(source, offset); got != want {
				t.Fatalf("%q at %d: %+v, want %+v", source, offset, got, want)
			}
		}
	}
}

func TestSourceIndexConvertsOffsetsLikeTheWalk(t *testing.T) {
	for _, source := range indexedSources {
		idx := newSourceIndex(source)
		for u16 := -2; u16 <= idx.u16Len+2; u16++ {
			if got, want := idx.byteAt(u16), byteIndex(source, u16); got != want {
				t.Fatalf("%q: byteAt(%d) = %d, want %d", source, u16, got, want)
			}
		}
		for b := range source { // every rune boundary
			if got, want := idx.u16At(b), utf16Index(source, b); got != want {
				t.Fatalf("%q: u16At(%d) = %d, want %d", source, b, got, want)
			}
		}
		if got, want := idx.u16At(len(source)), utf16Index(source, len(source)); got != want {
			t.Fatalf("%q: u16At(end) = %d, want %d", source, got, want)
		}
		for start := -1; start <= idx.u16Len+1; start++ {
			for end := start; end <= idx.u16Len+1; end++ {
				if got, want := idx.sliceAt(start, end), utf16Slice(source, start, end); got != want {
					t.Fatalf("%q: sliceAt(%d, %d) = %q, want %q", source, start, end, got, want)
				}
			}
		}
	}
}

func TestSpanFromOffsetsStillTakesAOneOffSpan(t *testing.T) {
	source := "ab\n😀c"
	want := Span{StartOffset: 1, EndOffset: 6, StartLine: 1, StartCol: 2, EndLine: 2, EndCol: 4}
	if got := spanFromOffsets(source, 1, 6); got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	if got := lineCol(source, 4); got != (LineCol{Line: 2, Col: 2}) {
		t.Fatalf("mid-surrogate lineCol: %+v", got)
	}
}
