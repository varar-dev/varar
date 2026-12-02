package core

import (
	"fmt"
	"slices"
	"sort"
	"strconv"
)

// Table row/cell comparison — port of cell-diff.ts / cell_diff.rs.

// CellDiff is the verdict for one comparison of one CELL — the atomic value a
// sensor checks against the document (a table cell, a header-bound row's cell,
// or a value captured from a paragraph). Expected vs actual, plus raw
// values and whether a parameter-type format produced actual.
type CellDiff struct {
	Column        string
	Span          Span
	Expected      string
	Actual        string
	Ok            bool
	ExpectedValue *Value
	ActualValue   *Value
	Formatted     bool
}

// newCellDiff is the five-component form (row/table paths): raw values nil, not
// formatted.
func newCellDiff(column string, span Span, expected, actual string, ok bool) CellDiff {
	return CellDiff{Column: column, Span: span, Expected: expected, Actual: actual, Ok: ok}
}

// RowCheck is one checked column of one header-bound row.
type RowCheck struct {
	Column string
	Value  string
	Span   Span
}

// NewRowCheck builds a RowCheck.
func NewRowCheck(column, value string, span Span) RowCheck {
	return RowCheck{Column: column, Value: value, Span: span}
}

// renderCellValue is display rules 2–4 of the mismatch-rendering chain: a string
// as-is, anything else a best-effort stringification.
func renderCellValue(value Value) string {
	switch value.Kind {
	case KindString:
		return value.Str
	case KindInt:
		return strconv.FormatInt(value.Int, 10)
	case KindFloat:
		return formatFloat(value.Float)
	case KindBool:
		if value.Bool {
			return "true"
		}
		return "false"
	case KindNull:
		return "null"
	default:
		// Port-native fallback (deliberately outside conformance): a bundle that
		// pins an object-valued actual must give the parameter type a format.
		return fmt.Sprintf("%v", value)
	}
}

// formatFloat renders a float the way the reference's `format!("{d}")` does — an
// integral value keeps no decimals, else shortest round-trip.
func formatFloat(d float64) string {
	if d == float64(int64(d)) {
		return strconv.FormatInt(int64(d), 10)
	}
	return strconv.FormatFloat(d, 'g', -1, 64)
}

// compareRow compares a row step's returned map against the row's cells. Only
// columns present on returned are checked; a non-map/nil return checks nothing.
// A key that is no column, or a map with no column at all, is a SEReturnShape
// error (#114).
func compareRow(returned *Value, checks []RowCheck) ([]CellDiff, *StepError) {
	if returned == nil || returned.Kind != KindMap {
		return nil, nil
	}
	obj := returned.Map
	columns := make([]string, len(checks))
	for i, check := range checks {
		columns[i] = check.Column
	}
	if err := checkRecordColumns(obj, columns, ""); err != nil {
		return nil, err
	}
	var diffs []CellDiff
	for _, check := range checks {
		value, ok := obj[check.Column]
		if !ok {
			continue
		}
		actual := renderCellValue(value)
		diffs = append(diffs, newCellDiff(check.Column, check.Span, check.Value, actual, actual == check.Value))
	}
	return diffs, nil
}

// checkRecordColumns: a returned record checks only the columns it has (#114),
// so its keys must be columns of the table — a misspelt key would otherwise
// check nothing — and it must have at least one, or it checks nothing at all.
// Go maps are unordered, so the first unknown key is the first in sorted order.
func checkRecordColumns(record map[string]Value, columns []string, where string) *StepError {
	keys := make([]string, 0, len(record))
	for key := range record {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		if !slices.Contains(columns, key) {
			err := returnShapeError(fmt.Sprintf("%sunknown column \"%s\"", where, key))
			return &err
		}
	}
	for _, column := range columns {
		if _, ok := record[column]; ok {
			return nil
		}
	}
	err := returnShapeError(where + "returned no column of the table")
	return &err
}

// compareTable compares a whole-table step's returned table against the input
// table (the header row is labels, never compared). Rows given as lists
// reproduce every column; rows given as maps (keyed by header cell) check only
// the columns each map has — so a table can carry columns for people alone,
// such as a "why" column, that no step echoes back (#114). nil checks nothing;
// type/shape problems return a SEReturnShape error, including a map key that is
// no column and a map with no column at all.
func compareTable(returned *Value, input Table) ([]CellDiff, *StepError) {
	if returned == nil {
		return nil, nil
	}
	if returned.Kind != KindList {
		err := returnShapeError(fmt.Sprintf("expected a table (array of rows), got %s", returned.TypeName()))
		return nil, &err
	}
	rows := returned.List
	columns := input.Header.Cells
	dataRows := input.Rows
	if len(rows) != len(dataRows) {
		err := returnShapeError(fmt.Sprintf("expected %d row(s), got %d", len(dataRows), len(rows)))
		return nil, &err
	}
	allArrays := true
	allRecords := true
	for _, r := range rows {
		if r.Kind != KindList {
			allArrays = false
		}
		if r.Kind != KindMap {
			allRecords = false
		}
	}
	if !allArrays && !allRecords {
		err := returnShapeError("table rows must be all arrays or all objects")
		return nil, &err
	}

	var diffs []CellDiff
	for i := range dataRows {
		dataRow := dataRows[i]
		ret := rows[i]
		if allRecords {
			if err := checkRecordColumns(ret.Map, columns, fmt.Sprintf("row %d: ", i)); err != nil {
				return nil, err
			}
		}
		if allArrays {
			if len(ret.List) != len(columns) {
				err := returnShapeError(fmt.Sprintf("row %d: expected %d column(s), got %d", i, len(columns), len(ret.List)))
				return nil, &err
			}
		}
		for j, column := range columns {
			var actualValue Value
			if allArrays {
				actualValue = ret.List[j]
			} else {
				v, ok := ret.Map[column]
				if !ok {
					continue
				}
				actualValue = v
			}
			expected := ""
			if j < len(dataRow.Cells) {
				expected = dataRow.Cells[j]
			}
			actual := renderCellValue(actualValue)
			span := dataRow.Span
			if j < len(dataRow.CellSpans) {
				span = dataRow.CellSpans[j]
			}
			diffs = append(diffs, newCellDiff(column, span, expected, actual, actual == expected))
		}
	}
	return diffs, nil
}
