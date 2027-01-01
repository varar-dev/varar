package core

import (
	"reflect"
	"strings"
	"testing"
)

func scanKinds(blocks []Block) []string {
	kinds := []string{}
	for _, b := range blocks {
		kinds = append(kinds, reflect.TypeOf(b).Name())
	}
	return kinds
}

func rowCells(table Table) [][]string {
	out := [][]string{}
	for _, r := range table.Rows {
		out = append(out, r.Cells)
	}
	return out
}

func wantEqual(t *testing.T, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

// GFM makes the outer pipes optional; a row without them is still a row (#250).
func TestTableRowsMayOmitTheLeadingAndTrailingPipe(t *testing.T) {
	blocks := scan(newSourceIndex("| year | days |\n|------|------|\n| 2023 | 365  |\n| 2024 | 366\n" +
		"2025 | 365 |\n1900 | 999\n  | 2000 | 366  |"))
	wantEqual(t, scanKinds(blocks), []string{"Table"})
	wantEqual(t, rowCells(blocks[0].(Table)), [][]string{
		{"2023", "365"}, {"2024", "366"}, {"2025", "365"}, {"1900", "999"}, {"2000", "366"},
	})
}

func TestHeaderAndDelimiterRowsMayOmitTheirOuterPipes(t *testing.T) {
	for _, source := range []string{
		"year | days\n--- | ---\n2023 | 365",
		"| year | days\n|---|---\n| 2023 | 365",
		"year | days |\n---|---|\n2023 | 365 |",
		"  | year | days |\n  |---|---|\n  | 2023 | 365 |",
	} {
		t.Run(source, func(t *testing.T) {
			blocks := scan(newSourceIndex(source))
			wantEqual(t, scanKinds(blocks), []string{"Table"})
			wantEqual(t, blocks[0].(Table).Header.Cells, []string{"year", "days"})
			wantEqual(t, rowCells(blocks[0].(Table)), [][]string{{"2023", "365"}})
		})
	}
}

func TestTextAboveDashesThatAreNoMatchingDelimiterRowIsNotATable(t *testing.T) {
	for _, source := range []string{"some text\n---", "a | b\n---", "a | b | c\n--- | ---", "- a | b\n--- | ---"} {
		for _, kind := range scanKinds(scan(newSourceIndex(source))) {
			if kind == "Table" {
				t.Errorf("%q was read as a table", source)
			}
		}
	}
}

func TestATableWithoutOuterPipesEndsTheParagraphAboveIt(t *testing.T) {
	blocks := scan(newSourceIndex("these years:\nyear | days\n--- | ---\n2023 | 365"))
	wantEqual(t, scanKinds(blocks), []string{"Paragraph", "Table"})
}

// ADR 0012: a paragraph hugging a table is a table row, per GFM.
func TestALineDirectlyUnderATableIsARow(t *testing.T) {
	blocks := scan(newSourceIndex("| n |\n|---|\n| 7 |\nThen it works.\n\nAfter."))
	wantEqual(t, scanKinds(blocks), []string{"Table", "Paragraph"})
	wantEqual(t, rowCells(blocks[0].(Table)), [][]string{{"7"}, {"Then it works."}})
}

func TestAnotherBlockEndsTheTableWithoutABlankLine(t *testing.T) {
	for _, next := range []string{"# h", "- item", "1. item", "> quote", "```", "---", "<!-- @tag -->"} {
		blocks := scan(newSourceIndex("| n |\n|---|\n| 7 |\n" + next))
		if len(blocks) != 2 || len(blocks[0].(Table).Rows) != 1 {
			t.Errorf("%q did not end the table: %v", next, blocks)
		}
	}
}

func TestParseRowCellsSpansSliceBackToTheCells(t *testing.T) {
	for source, want := range map[string][]string{
		"hello world":  {"hello world"},
		"| only one":   {"only one"},
		"  🎉 | bb |  ": {"🎉", "bb"},
		"|| a ||":      {"", "a", ""},
		"|  |":         {""},
		"|":            {""},
	} {
		idx := newSourceIndex(source)
		got := parseRowCells(source, 0, idx)
		wantEqual(t, got.Cells, want)
		for i, s := range got.CellSpans {
			wantEqual(t, utf16Len(want[i]), s.EndOffset-s.StartOffset)
			if want[i] != "" {
				at := utf16Index(source, strings.Index(source, want[i]))
				wantEqual(t, s.StartOffset, at)
			}
		}
	}
}
