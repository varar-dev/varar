package core

import "strings"

// RowCells holds parallel, same-length trimmed cells and their source spans.
type RowCells struct {
	Cells     []string
	CellSpans []Span
}

// parseRowCells splits lineText (a `| a | b |` row) into trimmed cells and each
// cell's source span. lineStartOffset is the row's UTF-16 start offset in the source idx indexes.
// The outer pipes and any indentation are optional, per GFM.
// Port of table-cells.ts / table_cells.rs.
func parseRowCells(lineText string, lineStartOffset int, idx *sourceIndex) RowCells {
	inner, innerStartByte := innerRow(lineText)
	innerStart := utf16Index(lineText, innerStartByte)

	cells := []string{}
	cellSpans := []Span{}
	cursor := 0
	for _, seg := range strings.Split(inner, "|") {
		trimmed := javaStrip(seg)
		leading := utf16Len(seg) - utf16Len(javaStripLeading(seg))
		absStart := lineStartOffset + innerStart + cursor + leading
		cellSpans = append(cellSpans, idx.spanAt(absStart, absStart+utf16Len(trimmed)))
		cells = append(cells, trimmed)
		cursor += utf16Len(seg) + 1 // +1 for the '|' delimiter
	}
	return RowCells{Cells: cells, CellSpans: cellSpans}
}

// columnCount is the number of cells parseRowCells finds in lineText.
func columnCount(lineText string) int {
	inner, _ := innerRow(lineText)
	return strings.Count(inner, "|") + 1
}

// innerRow is the row without its indentation and without the one outer pipe
// each end may have, and the byte offset it starts at.
func innerRow(lineText string) (string, int) {
	rest := javaStripLeading(lineText)
	start := len(lineText) - len(rest)
	if strings.HasPrefix(rest, "|") {
		start++
	}
	inner := strings.TrimRightFunc(lineText[start:], isJavaWhitespace)
	return strings.TrimSuffix(inner, "|"), start
}
