package core

// Where a failure points in the .md — port of failure-anchor.ts /
// failure_anchor.rs. A mismatch anchors at its first failing span; anything else
// at the fallback (the step's match start).

func anchor(error StepError, fallback Span) Span {
	switch error.Kind {
	case SECellMismatch:
		if len(error.Cells) > 0 {
			return error.Cells[0].Span
		}
		return fallback
	default:
		return fallback
	}
}
