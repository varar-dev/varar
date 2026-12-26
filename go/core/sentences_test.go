package core

import (
	"reflect"
	"strings"
	"testing"
)

// Mirrors typescript/packages/core/tests/sentences.test.ts.

func sentenceTexts(text string) []string {
	var out []string
	for _, s := range splitSentences(text) {
		out = append(out, s.text)
	}
	return out
}

func assertTexts(t *testing.T, text string, want ...string) {
	t.Helper()
	if got := sentenceTexts(text); !reflect.DeepEqual(got, want) {
		t.Fatalf("splitSentences(%q) = %q, want %q", text, got, want)
	}
}

func TestSentencesSplitsOnTerminators(t *testing.T) {
	assertTexts(t, "First sentence. Second one? Third one!", "First sentence.", "Second one?", "Third one!")
}

func TestSentencesKeepsOffsetsRelativeToInput(t *testing.T) {
	got := splitSentences("Alpha. Beta.")
	want := []sentence{
		{text: "Alpha.", startOffset: 0, endOffset: 6, offsets: []sentenceOffset{{0, 0}}},
		{text: "Beta.", startOffset: 7, endOffset: 12, offsets: []sentenceOffset{{0, 7}}},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestSentencesNoSplitInsideNumbers(t *testing.T) {
	assertTexts(t, "The price is $1.50 today.", "The price is $1.50 today.")
}

func TestSentencesNoSplitOnAbbreviations(t *testing.T) {
	assertTexts(t, "Use e.g. coffee. It works.", "Use e.g. coffee.", "It works.")
}

func TestSentencesBlankLineIsBoundary(t *testing.T) {
	assertTexts(t, "First.\n\nSecond.", "First.", "Second.")
}

func TestSentencesBacktickCodeSpanIsOneToken(t *testing.T) {
	assertTexts(t, "Run `npm test` first. Then `git push`.", "Run `npm test` first.", "Then `git push`.")
}

func TestSentencesFinalSentenceNeedsNoTerminator(t *testing.T) {
	assertTexts(t, "Alpha. Beta", "Alpha.", "Beta")
}

func TestSentencesNoSplitInsideDoubleQuotes(t *testing.T) {
	assertTexts(t, `Alpha "with . and ? inside" beta. Gamma.`, `Alpha "with . and ? inside" beta.`, "Gamma.")
}

func TestSentencesSoftLineBreakIsSpace(t *testing.T) {
	assertTexts(t, "Anne's second agent\njoins with the agent link.", "Anne's second agent joins with the agent link.")
}

func TestSentencesSpacesAroundSoftBreakCollapse(t *testing.T) {
	assertTexts(t, "A list item that\n   wraps here", "A list item that wraps here")
}

func TestSentencesMapsOffsetsPastSoftBreak(t *testing.T) {
	text := "Alpha beta\n  gamma."
	got := splitSentences(text)
	if len(got) != 1 {
		t.Fatalf("got %d sentences", len(got))
	}
	s := got[0]
	if s.text != "Alpha beta gamma." {
		t.Fatalf("text = %q", s.text)
	}
	gamma := strings.Index(s.text, "gamma")
	if sliced := text[blockOffset(s, gamma):blockOffset(s, gamma+5)]; sliced != "gamma" {
		t.Fatalf("sliced %q", sliced)
	}
	// The space a line break became maps to where the line break starts.
	if got, want := blockOffset(s, strings.Index(s.text, " gamma")), strings.Index(text, "\n"); got != want {
		t.Fatalf("space maps to %d, want %d", got, want)
	}
	if s.endOffset != len(text) {
		t.Fatalf("endOffset = %d, want %d", s.endOffset, len(text))
	}
}

func TestSentencesTwoSpaceHardBreak(t *testing.T) {
	assertTexts(t, "Given I greet \"world\"  \nThen the greeting is \"Hello, world!\"",
		`Given I greet "world"`, `Then the greeting is "Hello, world!"`)
}

func TestSentencesBackslashHardBreak(t *testing.T) {
	text := "First line\\\nSecond line"
	assertTexts(t, text, "First line", "Second line")
	if got, want := splitSentences(text)[1].startOffset, strings.Index(text, "Second"); got != want {
		t.Fatalf("startOffset = %d, want %d", got, want)
	}
}

func TestSentencesTerminatorsOutsideQuotes(t *testing.T) {
	assertTexts(t, `Alpha "with ! inside". Beta "and ? inside"!`, `Alpha "with ! inside".`, `Beta "and ? inside"!`)
}

// Offsets are UTF-16: an astral character before a soft break shifts the
// block offsets by two.
func TestSentencesSoftBreakOffsetsAreUTF16(t *testing.T) {
	s := splitSentences("😀 a\n b")[0]
	if s.text != "😀 a b" {
		t.Fatalf("text = %q", s.text)
	}
	want := []sentenceOffset{{0, 0}, {5, 6}}
	if !reflect.DeepEqual(s.offsets, want) {
		t.Fatalf("offsets = %+v, want %+v", s.offsets, want)
	}
}
