package core

import "regexp"

// Splits a block of text into sentence-level spans so the matcher can try each
// sentence independently — port of sentences.ts / sentences.rs. Operates on
// runes with a running UTF-16 offset table; emitted offsets are UTF-16.

// sentence is one sentence of a block's text, as the matcher sees it.
//
// A soft line break (a plain newline inside a paragraph, which Markdown renders
// as a space) is not a boundary: the line break and the spaces around it read
// as one space in text, so a step expression can span a wrapped line. Only a
// hard line break ends a sentence (see splitSentences). Because collapsing a
// line break changes the text's length, offsets maps a position in text back to
// the block text: use blockOffset. All offsets are UTF-16.
type sentence struct {
	text string
	// Where the sentence starts and ends in the block text.
	startOffset int
	endOffset   int
	// Where each stretch of text starts in the block text, in order. The first
	// entry is always {0, startOffset}; every soft line break adds one after the
	// space it became.
	offsets []sentenceOffset
}

type sentenceOffset struct {
	textOffset  int
	blockOffset int
}

var abbreviations = []string{"e.g.", "i.e.", "etc.", "cf.", "vs."}

// softBreak is a soft line break and the spaces or tabs around it: one space in
// a sentence.
var softBreak = regexp.MustCompile(`[ \t]*\n[ \t]*`)

// splitSentences splits text into sentences on ./!/? (with the guards below)
// and on hard line breaks: a line ending in a backslash or in two or more
// spaces (CommonMark's hard line break), or followed by a blank line. Any other
// newline is a soft line break and stays inside the sentence. Backtick
// code-span and double-quoted interiors never split, and decimals and a fixed
// abbreviation list are non-terminating dots.
func splitSentences(text string) []sentence {
	chars := []rune(text)
	n := len(chars)

	// Prefix table: cpToU16[i] = UTF-16 offset of char i; cpToU16[n] = total.
	cpToU16 := make([]int, n+1)
	for i := 0; i < n; i++ {
		cpToU16[i+1] = cpToU16[i] + utf16RuneLen(chars[i])
	}

	// Mark backtick code spans and double-quoted strings as no-split zones.
	skip := make([]bool, n)
	j := 0
	for j < n {
		c := chars[j]
		if c == '`' || c == '"' {
			close := findChar(chars, j+1, c)
			if close < 0 {
				break
			}
			for k := j; k <= close; k++ {
				skip[k] = true
			}
			j = close
		}
		j++
	}

	var out []sentence
	segmentStart := 0
	i := 0
	for i < n {
		if skip[i] {
			i++
			continue
		}
		ch := chars[i]
		terminator := ch == '.' || ch == '!' || ch == '?'
		if (terminator && !(ch == '.' && isInsideNumberOrAbbrev(chars, i))) || isHardBreak(chars, i) {
			// A terminator belongs to its sentence; a hard break's backslash is markup.
			end := i
			if terminator {
				end = i + 1
			} else if i > 0 && chars[i-1] == '\\' {
				end = i - 1
			}
			out = pushSegment(out, chars, cpToU16, segmentStart, end)
			if terminator {
				i++
			}
			// Skip following whitespace so the next sentence starts at content.
			for i < n && isSentenceSpace(chars[i]) {
				i++
			}
			segmentStart = i
			continue
		}
		i++
	}
	out = pushSegment(out, chars, cpToU16, segmentStart, n)
	return out
}

// blockOffset is where textOffset (a UTF-16 position in s.text) is in the
// block text.
func blockOffset(s sentence, textOffset int) int {
	at := sentenceOffset{textOffset: 0, blockOffset: s.startOffset}
	for _, o := range s.offsets {
		if o.textOffset > textOffset {
			break
		}
		at = o
	}
	return at.blockOffset + (textOffset - at.textOffset)
}

// isHardBreak reports whether chars[i] is a newline that ends a sentence: after
// a backslash, after two or more spaces, or before a blank line (or the end of
// the text).
func isHardBreak(chars []rune, i int) bool {
	if chars[i] != '\n' {
		return false
	}
	if i > 0 && chars[i-1] == '\\' {
		return true
	}
	if i > 1 && chars[i-1] == ' ' && chars[i-2] == ' ' {
		return true
	}
	j := i + 1
	for j < len(chars) && (chars[j] == ' ' || chars[j] == '\t') {
		j++
	}
	return j >= len(chars) || chars[j] == '\n'
}

func isSentenceSpace(r rune) bool { return r == ' ' || r == '\t' || r == '\n' }

// collapseSoftBreaks is the text of a block-text range as a sentence reads it:
// soft line breaks, and the spaces around them, as one space.
func collapseSoftBreaks(text string) string {
	return softBreak.ReplaceAllLiteralString(text, " ")
}

func findChar(chars []rune, from int, target rune) int {
	for k := from; k < len(chars); k++ {
		if chars[k] == target {
			return k
		}
	}
	return -1
}

func pushSegment(out []sentence, chars []rune, cpToU16 []int, start, end int) []sentence {
	if end <= start {
		return out
	}
	raw := string(chars[start:end])
	slice := javaStrip(raw)
	if slice == "" {
		return out
	}
	leading := utf16Len(raw) - utf16Len(javaStripLeading(raw))
	startOffset := cpToU16[start] + leading
	offsets := []sentenceOffset{{textOffset: 0, blockOffset: startOffset}}
	text := ""
	last := 0 // byte index into slice
	for _, m := range softBreak.FindAllStringIndex(slice, -1) {
		text += slice[last:m[0]] + " "
		last = m[1]
		offsets = append(offsets, sentenceOffset{textOffset: utf16Len(text), blockOffset: startOffset + utf16Index(slice, last)})
	}
	text += slice[last:]
	return append(out, sentence{
		text:        text,
		startOffset: startOffset,
		endOffset:   startOffset + utf16Len(slice),
		offsets:     offsets,
	})
}

func isInsideNumberOrAbbrev(chars []rune, dotPos int) bool {
	var prev, next rune
	if dotPos > 0 {
		prev = chars[dotPos-1]
	}
	if dotPos+1 < len(chars) {
		next = chars[dotPos+1]
	}
	if isASCIIDigit(prev) && isASCIIDigit(next) {
		return true
	}
	// Known abbreviations ending at dotPos+1.
	for _, abbrev := range abbreviations {
		length := len([]rune(abbrev))
		from := dotPos + 1 - length
		if from < 0 {
			from = 0
		}
		candidate := string(chars[from : dotPos+1])
		if candidate == abbrev {
			return true
		}
	}
	// Lowercase letter following → likely intra-word.
	return next >= 'a' && next <= 'z'
}

func isASCIIDigit(r rune) bool { return r >= '0' && r <= '9' }
