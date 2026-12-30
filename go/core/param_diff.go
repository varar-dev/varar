package core

import "fmt"

// Parameter comparison — port of param-diff.ts / param_diff.rs. Compares a
// sensor's returned inline actuals against the values captured from the document.

// compareParamsWithFormats compares returned actuals against the values
// captured from the document, answering the cells that differ. expected,
// paramSpans and sourceTexts align 1:1 with returned; the caller validates
// length first. formats carries each parameter type's display formatter (or
// nil), used only to render the two texts.
func compareParamsWithFormats(returned, expected []Value, paramSpans []Span, sourceTexts []string, formats []FormatFn) []CellMismatch {
	var mismatches []CellMismatch
	for i := 0; i < len(expected); i++ {
		if ValueEqual(returned[i], expected[i]) {
			continue
		}
		var format FormatFn
		if formats != nil && i < len(formats) {
			format = formats[i]
		}
		expectedSide := paramSide(expected[i], format)
		if i < len(sourceTexts) {
			expectedSide = Side{Value: expected[i], Text: sourceTexts[i]}
		}
		actual := paramSide(returned[i], format)
		mismatch := CellMismatch{
			Label:    fmt.Sprintf("cell %d", i+1),
			Span:     paramSpans[i],
			Expected: expectedSide,
			Actual:   actual,
		}
		// A text the type's format wrote is in the oath's notation (ADR 0024).
		if !actual.Fallback {
			text := actual.Text
			mismatch.Replacement = &text
		}
		mismatches = append(mismatches, mismatch)
	}
	return mismatches
}

// paramSide is one side of a parameter mismatch. The parameter type's format
// wins when it has one (document notation — the only rendering conformance can
// pin), then the shared rendering, marked as a fallback.
func paramSide(value Value, format FormatFn) Side {
	if format != nil {
		if rendered, ok := format(value); ok {
			return Side{Value: value, Text: rendered}
		}
	}
	return Side{Value: value, Text: renderCellValue(value), Fallback: true}
}
