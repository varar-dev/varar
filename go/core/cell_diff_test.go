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
	if len(diffs) != 1 || diffs[0].Column != "score" || diffs[0].Expected != "9" || diffs[0].Actual != "6" || diffs[0].Ok {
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
	if len(diffs) != 2 {
		t.Fatalf("want 2 diffs, got %+v", diffs)
	}
	want := []struct {
		column, expected, actual string
		ok                       bool
	}{{"after", "VAR", "VAR", true}, {"after", "BDD", "BDX", false}}
	for i, w := range want {
		d := diffs[i]
		if d.Column != w.column || d.Expected != w.expected || d.Actual != w.actual || d.Ok != w.ok {
			t.Fatalf("diff %d: want %+v, got %+v", i, w, d)
		}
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
