package core

// Doc-string comparison — port of doc-string-diff.ts / doc_string_diff.rs.

// DocStringLabel is the label a doc-string cell carries,
// so its mismatch message reads `doc string: expected … but was …`.
const DocStringLabel = "doc string"

// compareDocString compares a doc-string step's return against the fence body
// (exact equality, trailing newline included).
//
// A doc string is ONE CELL, compared whole, so a difference is an ordinary
// CellMismatch and the executor raises the same SECellMismatch as any other cell.
// The two texts are quoted; the values are the strings themselves. A doc string routinely differs only in
// whitespace, and bare text would render a missing trailing newline as no
// difference at all.
//
// returned nil → no check. A non-string return → a SEReturnShape StepError.
func compareDocString(returned *Value, content string, span Span) (*CellMismatch, *StepError) {
	if returned == nil {
		return nil, nil
	}
	if returned.Kind != KindString {
		err := returnShapeError("expected a doc string (string), got " + returned.TypeName())
		return nil, &err
	}
	s := returned.Str
	if s == content {
		return nil, nil
	}
	return &CellMismatch{
		Label:    DocStringLabel,
		Span:     span,
		Expected: Side{Value: content, Text: quote(content)},
		Actual:   Side{Value: s, Text: quote(s)},
	}, nil
}
