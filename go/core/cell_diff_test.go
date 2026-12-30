package core

import "testing"

// Port of the record-row cases of cell-diff.test.ts (#114): a returned record
// checks only the columns it has, so its keys must name columns and it must
// name at least one.

var cellDiffChecks = []RowCheck{
	NewRowCheck("dice", "3, 3, 3, 4, 4", Span{}),
	NewRowCheck("score", "9", Span{}),
}

// | before | after | over two data rows: var → VAR, bdd → BDD.
var cellDiffTable = Table{
	Header: Row{Cells: []string{"before", "after"}},
	Rows: []Row{
		{Cells: []string{"var", "VAR"}},
		{Cells: []string{"bdd", "BDD"}},
	},
}

func record(kv ...string) Value {
	m := map[string]Value{}
	for i := 0; i+1 < len(kv); i += 2 {
		m[kv[i]] = StrValue(kv[i+1])
	}
	return MapValue(m)
}

func wantShapeError(t *testing.T, err *StepError, msg string) {
	t.Helper()
	if err == nil {
		t.Fatalf("want ReturnShapeError %q, got none", msg)
	}
	if err.Kind != SEReturnShape || err.ReturnShapeMsg != msg {
		t.Fatalf("want ReturnShapeError %q, got %+v", msg, *err)
	}
}

func TestCompareRowChecksOnlyReturnedColumns(t *testing.T) {
	ret := record("score", "6")
	diffs, err := compareRow(&ret, cellDiffChecks)
	if err != nil {
		t.Fatalf("unexpected error: %+v", *err)
	}
	if len(diffs) != 1 || diffs[0].Label != "score" || diffs[0].Expected.Text != "9" || diffs[0].Actual.Text != "6" {
		t.Fatalf("unexpected diffs: %+v", diffs)
	}
}

func TestCompareRowUnknownKeyIsShapeError(t *testing.T) {
	ret := record("score", "9", "nope", "1")
	_, err := compareRow(&ret, cellDiffChecks)
	wantShapeError(t, err, `unknown column "nope"`)
}

func TestCompareRowNoColumnIsShapeError(t *testing.T) {
	ret := record()
	_, err := compareRow(&ret, cellDiffChecks)
	wantShapeError(t, err, "returned no column of the table")
}

func TestCompareTableRecordChecksOnlyItsColumns(t *testing.T) {
	ret := ListOf([]Value{record("after", "VAR"), record("after", "BDX")})
	diffs, err := compareTable(&ret, cellDiffTable)
	if err != nil {
		t.Fatalf("unexpected error: %+v", *err)
	}
	// Only the cell that differs is answered.
	if len(diffs) != 1 {
		t.Fatalf("want 1 mismatch, got %+v", diffs)
	}
	if d := diffs[0]; d.Label != "after" || d.Expected.Text != "BDD" || d.Actual.Text != "BDX" {
		t.Fatalf("unexpected mismatch: %+v", d)
	}
}

func TestCompareTableUnknownRecordKeyIsShapeError(t *testing.T) {
	ret := ListOf([]Value{record("after", "VAR"), record("before", "bdd", "aftr", "BDD")})
	_, err := compareTable(&ret, cellDiffTable)
	wantShapeError(t, err, `row 1: unknown column "aftr"`)
}

func TestCompareTableRecordWithNoColumnIsShapeError(t *testing.T) {
	ret := ListOf([]Value{record("after", "VAR"), record()})
	_, err := compareTable(&ret, cellDiffTable)
	wantShapeError(t, err, "row 1: returned no column of the table")
}

func TestCompareTableArrayRowStillReproducesEveryColumn(t *testing.T) {
	ret := ListOf([]Value{ListOf([]Value{StrValue("var")}), ListOf([]Value{StrValue("bdd")})})
	_, err := compareTable(&ret, cellDiffTable)
	wantShapeError(t, err, "row 0: expected 2 column(s), got 1")
}

// ADR 0024: a mismatched cell says what text would make it pass, when the
// core can write it in the oath's notation.
func TestReplacementIsTheTextTheOathWouldHold(t *testing.T) {
	span := spanFromOffsets("x", 0, 1)
	if r := textMismatch("n", span, "5", "4").Replacement; r == nil || *r != "4" {
		t.Errorf("table cell: %v", r)
	}
	for _, text := range []string{" 4", "4\n", "a | b", "|", "\u00a04"} {
		if r := textMismatch("n", span, "5", text).Replacement; r != nil {
			t.Errorf("%q fits no cell, got %q", text, *r)
		}
	}
	if r := textMismatch("n", span, "5", `a \| b`).Replacement; r == nil {
		t.Error("an escaped pipe fits a cell")
	}

	doc := func(returned string) *string {
		m, _ := compareDocString(Ptr(StrValue(returned)), "x\n", span)
		return m.Replacement
	}
	if r := doc("bye\n"); r == nil || *r != "bye\n" {
		t.Errorf("doc string: %v", r)
	}
	if r := doc(""); r == nil || *r != "" {
		t.Errorf("empty doc string: %v", r)
	}
	for _, text := range []string{"bye", "a\n```\nb\n", "a\n   ~~~\n"} {
		if r := doc(text); r != nil {
			t.Errorf("%q fits no fence, got %q", text, *r)
		}
	}
}

func TestFormatStringChoosesItsQuotes(t *testing.T) {
	cases := map[string]string{
		`Dune`:            `"Dune"`,
		`Dune's end`:      `"Dune's end"`,
		`the "other" one`: `'the "other" one'`,
		`"Fear" isn't it`: `"\"Fear\" isn't it"`,
	}
	for in, want := range cases {
		if got := formatString(in); got != want {
			t.Errorf("formatString(%q) = %s, want %s", in, got, want)
		}
	}
}
