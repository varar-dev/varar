package core

import (
	"regexp"
	"strings"
)

// Turns raw Markdown into a flat list of Block nodes — port of scanner.ts /
// scanner.rs. Offsets in stored spans are UTF-16 code units; the line splitter
// keeps a running (byte, UTF-16) dual cursor and per-line regex offsets are
// converted from bytes to UTF-16.

// rawLine is one line of source, with its UTF-16 and byte offsets in the source.
type rawLine struct {
	text        string
	startOffset int
	endOffset   int
	startByte   int
	endByte     int
}

// The `\1` backreference is expanded into three alternatives (RE2 has no
// backreferences); otherwise these mirror the reference patterns.
var (
	thematicRE    = regexp.MustCompile(`^\s*(?:-(?:\s*-){2,}|\*(?:\s*\*){2,}|_(?:\s*_){2,})\s*$`)
	ulRE          = regexp.MustCompile(`^(\s*)([-*+])\s+(.*)$`)
	olRE          = regexp.MustCompile(`^(\s*)([0-9]+)([.)])\s+(.*)$`)
	bqRE          = regexp.MustCompile(`^>\s?(.*)$`)
	fenceRE       = regexp.MustCompile("^(`{3,})\\s*(\\S*)\\s*$")
	rowRE         = regexp.MustCompile(`^\|(.+)\|\s*$`)
	delimRE       = regexp.MustCompile(`^ {0,3}\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$`)
	headerRowRE   = regexp.MustCompile(`^ {0,3}\S`)
	headingRE     = regexp.MustCompile(`^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$`)
	headingPrefRE = regexp.MustCompile(`^#{1,6}\s+`)
	// ADR 0020: an HTML comment block opens on a line starting with `<!--`, up
	// to three spaces in, and may interrupt a paragraph.
	commentRE = regexp.MustCompile(`^ {0,3}<!--`)
)

// scan scans the indexed source into a list of Block nodes. Every span is taken
// from idx, so the source is indexed once rather than walked per span.
func scan(idx *sourceIndex) []Block {
	lines := splitLines(idx.source)
	var blocks []Block

	i := 0
	for i < len(lines) {
		if javaTrim(lines[i].text) == "" {
			i++
			continue
		}
		if fence, next, ok := tryFence(idx, lines, i); ok {
			blocks = append(blocks, fence)
			i = next
			continue
		}
		if comment, next, ok := tryComment(idx, lines, i); ok {
			blocks = append(blocks, comment)
			i = next
			continue
		}
		if table, next, ok := tryTable(idx, lines, i); ok {
			blocks = append(blocks, table)
			i = next
			continue
		}
		if tb, ok := tryThematicBreak(idx, lines[i]); ok {
			blocks = append(blocks, tb)
			i++
			continue
		}
		if quote, next, ok := tryBlockquote(idx, lines, i); ok {
			blocks = append(blocks, quote)
			i = next
			continue
		}
		if heading, ok := tryHeading(idx, lines[i]); ok {
			blocks = append(blocks, heading)
			i++
			continue
		}
		if item, ok := tryListItem(idx, lines[i]); ok {
			blocks = append(blocks, item)
			i++
			continue
		}
		paragraph, next := consumeParagraph(idx, lines, i)
		if image, ok := imageOf(idx, paragraph); ok {
			blocks = append(blocks, image)
		} else {
			blocks = append(blocks, paragraph)
		}
		i = next
	}
	return blocks
}

func splitLines(source string) []rawLine {
	var out []rawLine
	byteStart := 0
	u16Start := 0
	u16 := 0
	for byteI, c := range source {
		if c == '\n' {
			out = append(out, rawLine{
				text:        source[byteStart:byteI],
				startOffset: u16Start,
				endOffset:   u16,
				startByte:   byteStart,
				endByte:     byteI,
			})
			byteStart = byteI + 1
			u16Start = u16 + 1
		}
		u16 += utf16RuneLen(c)
	}
	out = append(out, rawLine{
		text:        source[byteStart:],
		startOffset: u16Start,
		endOffset:   u16,
		startByte:   byteStart,
		endByte:     len(source),
	})
	return out
}

func tryThematicBreak(idx *sourceIndex, line rawLine) (Block, bool) {
	if !thematicRE.MatchString(line.text) {
		return nil, false
	}
	return ThematicBreak{Span: idx.spanAt(line.startOffset, line.endOffset)}, true
}

func tryHeading(idx *sourceIndex, line rawLine) (Block, bool) {
	m := headingRE.FindStringSubmatch(line.text)
	if m == nil {
		return nil, false
	}
	hashes := m[1]
	text := javaTrim(m[2])
	return Heading{
		Level: len(hashes),
		Text:  text,
		Span:  idx.spanAt(line.startOffset, line.endOffset),
	}, true
}

func tryListItem(idx *sourceIndex, line rawLine) (Block, bool) {
	if ul := ulRE.FindStringSubmatch(line.text); ul != nil {
		text := ul[3]
		markerStart := line.startOffset + utf16Len(ul[1])
		markerEnd := markerStart + utf16Len(ul[2])
		textStart := line.startOffset + utf16Index(line.text, strings.Index(line.text, text))
		return ListItem{
			Text:       text,
			Span:       idx.spanAt(line.startOffset, line.endOffset),
			SegmentMap: []SegmentOffset{{TextOffset: 0, SourceOffset: textStart}},
			Ordered:    false,
			MarkerSpan: idx.spanAt(markerStart, markerEnd),
		}, true
	}
	if ol := olRE.FindStringSubmatch(line.text); ol != nil {
		text := ol[4]
		markerStart := line.startOffset + utf16Len(ol[1])
		markerEnd := markerStart + utf16Len(ol[2]) + utf16Len(ol[3])
		textStart := line.startOffset + utf16Index(line.text, strings.Index(line.text, text))
		return ListItem{
			Text:       text,
			Span:       idx.spanAt(line.startOffset, line.endOffset),
			SegmentMap: []SegmentOffset{{TextOffset: 0, SourceOffset: textStart}},
			Ordered:    true,
			MarkerSpan: idx.spanAt(markerStart, markerEnd),
		}, true
	}
	return nil, false
}

func tryBlockquote(idx *sourceIndex, lines []rawLine, startIdx int) (Block, int, bool) {
	first := lines[startIdx]
	m := bqRE.FindStringSubmatch(first.text)
	if m == nil {
		return nil, 0, false
	}
	firstSegment := m[1]

	segments := []string{firstSegment}
	segmentMap := []SegmentOffset{{
		TextOffset:   0,
		SourceOffset: first.startOffset + utf16Index(first.text, strings.Index(first.text, firstSegment)),
	}}
	joinedTextOffset := utf16Len(firstSegment)

	i := startIdx + 1
	endOffset := first.endOffset
	for i < len(lines) {
		ln := lines[i]
		next := bqRE.FindStringSubmatch(ln.text)
		if next == nil {
			break
		}
		segment := next[1]
		joinedTextOffset++ // newline separator
		segmentMap = append(segmentMap, SegmentOffset{
			TextOffset:   joinedTextOffset,
			SourceOffset: ln.startOffset + utf16Index(ln.text, strings.Index(ln.text, segment)),
		})
		joinedTextOffset += utf16Len(segment)
		segments = append(segments, segment)
		endOffset = ln.endOffset
		i++
	}
	quote := Blockquote{
		Text:       strings.Join(segments, "\n"),
		Span:       idx.spanAt(first.startOffset, endOffset),
		SegmentMap: segmentMap,
	}
	return quote, i, true
}

func consumeParagraph(idx *sourceIndex, lines []rawLine, startIdx int) (Block, int) {
	first := lines[startIdx]
	endIdx := startIdx
	for endIdx+1 < len(lines) {
		t := lines[endIdx+1].text
		if javaTrim(t) == "" ||
			startsAnotherBlock(t) ||
			rowRE.MatchString(t) ||
			startsTable(lines, endIdx+1) {
			break
		}
		endIdx++
	}
	last := lines[endIdx]
	paragraph := Paragraph{
		Text:       idx.source[first.startByte:last.endByte],
		Span:       idx.spanAt(first.startOffset, last.endOffset),
		SegmentMap: []SegmentOffset{{TextOffset: 0, SourceOffset: first.startOffset}},
	}
	return paragraph, endIdx + 1
}

// startsAnotherBlock reports whether text opens a block that ends a paragraph or
// a table without a blank line.
func startsAnotherBlock(text string) bool {
	return headingPrefRE.MatchString(text) ||
		ulRE.MatchString(text) ||
		olRE.MatchString(text) ||
		bqRE.MatchString(text) ||
		fenceRE.MatchString(text) ||
		thematicRE.MatchString(text) ||
		commentRE.MatchString(text)
}

// tryComment reads an HTML comment block (ADR 0020), as CommonMark has it: it
// ends on the line holding `-->`, or at the end of the source when none does.
func tryComment(idx *sourceIndex, lines []rawLine, startIdx int) (Block, int, bool) {
	start := lines[startIdx]
	if !commentRE.MatchString(start.text) {
		return nil, 0, false
	}
	openByte := start.startByte + strings.Index(start.text, "<!--") + 4
	i := startIdx
	closeByte := -1
	for i < len(lines) {
		ln := lines[i]
		from := 0
		if i == startIdx {
			from = openByte - ln.startByte
		}
		if at := strings.Index(ln.text[from:], "-->"); at >= 0 {
			closeByte = ln.startByte + from + at
			break
		}
		i++
	}
	last := lines[min(i, len(lines)-1)]
	// Anything after `-->` on its line still belongs to the block; it makes the
	// content more than tags, so the text keeps it.
	var text string
	if closeByte >= 0 {
		text = idx.source[openByte:closeByte] + idx.source[closeByte+3:last.endByte]
	} else {
		text = idx.source[openByte:last.endByte]
	}
	return Comment{
		Text: text,
		Span: idx.spanAt(start.startOffset, last.endOffset),
	}, i + 1, true
}

func tryFence(idx *sourceIndex, lines []rawLine, startIdx int) (Block, int, bool) {
	start := lines[startIdx]
	open := fenceRE.FindStringSubmatch(start.text)
	if open == nil {
		return nil, 0, false
	}
	fenceMarker := open[1]
	info := javaTrim(open[2])

	i := startIdx + 1
	var bodyStartU16, bodyStartByte int
	haveBodyStart := false
	var bodyEndU16, bodyEndByte int
	haveBodyEnd := false
	endOffset := start.endOffset
	for i < len(lines) {
		ln := lines[i]
		if close := fenceRE.FindStringSubmatch(ln.text); close != nil {
			if len(close[1]) >= len(fenceMarker) {
				endOffset = ln.endOffset
				break
			}
		}
		if !haveBodyStart {
			bodyStartU16 = ln.startOffset
			bodyStartByte = ln.startByte
			haveBodyStart = true
		}
		// Include the newline that separates this line from the next.
		bodyEndU16 = ln.endOffset + 1
		bodyEndByte = ln.endByte + 1
		haveBodyEnd = true
		i++
	}

	sourceU16 := idx.u16Len
	clampedEndU16 := 0
	clampedEndByte := 0
	if haveBodyEnd {
		clampedEndU16 = min(bodyEndU16, sourceU16)
		clampedEndByte = min(bodyEndByte, len(idx.source))
	}
	body := ""
	if haveBodyStart && haveBodyEnd {
		body = idx.source[bodyStartByte:clampedEndByte]
	}
	fallback := start.endOffset
	bodyStartSpanU16 := fallback
	if haveBodyStart {
		bodyStartSpanU16 = bodyStartU16
	}
	bodyEndSpanU16 := fallback
	if haveBodyEnd {
		bodyEndSpanU16 = clampedEndU16
	}
	fence := Fence{
		Span:     idx.spanAt(start.startOffset, endOffset),
		Info:     info,
		Body:     body,
		BodySpan: idx.spanAt(bodyStartSpanU16, bodyEndSpanU16),
	}
	return fence, i + 1, true
}

// startsTable reports whether the line at i is a table header: a delimiter row
// follows it. GFM makes the outer pipes of both optional. Without them the
// delimiter row still needs a pipe and as many columns as the header, so that
// text above a `---` is not taken for a table.
func startsTable(lines []rawLine, i int) bool {
	if i+1 >= len(lines) {
		return false
	}
	header, delimiter := lines[i].text, lines[i+1].text
	if !delimRE.MatchString(delimiter) || !strings.Contains(delimiter, "|") {
		return false
	}
	if !headerRowRE.MatchString(header) {
		return false
	}
	if startsAnotherBlock(header) || startsAnotherBlock(delimiter) {
		return false
	}
	if rowRE.MatchString(header) && rowRE.MatchString(delimiter) {
		return true
	}
	return columnCount(header) == columnCount(delimiter)
}

// tryTable reads a table. Its body runs to a blank line or the start of another
// block, per GFM: any other line is a row, whatever pipes it has (#250).
func tryTable(idx *sourceIndex, lines []rawLine, startIdx int) (Block, int, bool) {
	if !startsTable(lines, startIdx) {
		return nil, 0, false
	}
	headerLine := lines[startIdx]
	delimLine := lines[startIdx+1]

	headerParsed := parseRowCells(headerLine.text, headerLine.startOffset, idx)
	header := Row{
		Cells:     headerParsed.Cells,
		CellSpans: headerParsed.CellSpans,
		Span:      idx.spanAt(headerLine.startOffset, headerLine.endOffset),
	}

	var rows []Row
	i := startIdx + 2
	for i < len(lines) {
		ln := lines[i]
		if javaTrim(ln.text) == "" || startsAnotherBlock(ln.text) {
			break
		}
		parsed := parseRowCells(ln.text, ln.startOffset, idx)
		rows = append(rows, Row{
			Cells:     parsed.Cells,
			CellSpans: parsed.CellSpans,
			Span:      idx.spanAt(ln.startOffset, ln.endOffset),
		})
		i++
	}
	endOffset := delimLine.endOffset
	if len(rows) > 0 {
		endOffset = rows[len(rows)-1].Span.EndOffset
	}
	table := Table{
		Span:   idx.spanAt(headerLine.startOffset, endOffset),
		Header: header,
		Rows:   rows,
	}
	return table, i, true
}

// ADR 0023: a paragraph that is nothing but one image. The destination has no
// whitespace or parentheses (or sits in `<…>`); the optional title is in double
// or single quotes. A paragraph with anything else in it stays a paragraph.
var imageRE = regexp.MustCompile(`^!\[([^\]]*)\]\(\s*(<[^<>]*>|[^\s()<>]+)(?:\s+(?:"([^"]*)"|'([^']*)'))?\s*\)$`)

func imageOf(idx *sourceIndex, block Block) (Image, bool) {
	paragraph, ok := block.(Paragraph)
	if !ok {
		return Image{}, false
	}
	text := javaTrim(paragraph.Text)
	m := imageRE.FindStringSubmatchIndex(text)
	if m == nil {
		return Image{}, false
	}
	written := text[m[4]:m[5]]
	target := written
	// Byte offsets from the regexp, counted in UTF-16 units for the span.
	before := paragraph.Text[:strings.Index(paragraph.Text, text)+m[4]]
	start := paragraph.Span.StartOffset + utf16Len(before)
	if strings.HasPrefix(written, "<") {
		target = written[1 : len(written)-1]
		start++
	}
	image := Image{
		Span:       paragraph.Span,
		Alt:        text[m[2]:m[3]],
		Target:     target,
		TargetSpan: idx.spanAt(start, start+utf16Len(target)),
	}
	switch {
	case m[6] >= 0:
		title := text[m[6]:m[7]]
		image.Title = &title
	case m[8] >= 0:
		title := text[m[8]:m[9]]
		image.Title = &title
	}
	return image, true
}
