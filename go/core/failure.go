package core

import (
	"fmt"
	"strings"
)

// The step-failure model — Go's replacement for the reference's typed exception
// hierarchy (CellMismatch, DocStringMismatch, ReturnShape, UnexpectedPass,
// author failure). A tagged StepError replaces instanceof dispatch.

// StepErrorKind classifies a StepError.
type StepErrorKind int

const (
	// SECellMismatch is one or more differing cells — an inline capture, a table
	// cell, a header-bound row's cell, or a doc string (only failing cells).
	SECellMismatch StepErrorKind = iota
	// SEReturnShape is a wrong return type/shape — an author mistake.
	SEReturnShape
	// SEUnexpectedPass is an error-fenced example that ran without failing.
	SEUnexpectedPass
	// SEHandler is an author-signalled failure or a recovered panic.
	SEHandler
	// SERelease is an example whose steps passed but whose state's release
	// failed (ADR 0021). It has no step and no source span.
	SERelease
	// SEComparator: the project's comparator wiring is wrong (ADR 0023) — none
	// registered for the media type, or an image that is not a file in the
	// project. An author mistake, not a difference between two images.
	SEComparator
)

// StepError is a step failure verdict — the closed union replacing the
// exception hierarchy.
type StepError struct {
	Kind           StepErrorKind
	Cells          []CellMismatch // SECellMismatch
	ReturnShapeMsg string         // SEReturnShape
	ComparatorMsg  string         // SEComparator
	Handler        HandlerError   // SEHandler
	Released       []error        // SERelease
}

// Message is the human-readable message (getMessage parity).
func (e StepError) Message() string {
	switch e.Kind {
	case SECellMismatch:
		parts := make([]string, len(e.Cells))
		for i, c := range e.Cells {
			parts[i] = c.Message()
		}
		return strings.Join(parts, "; ")
	case SEReturnShape:
		return e.ReturnShapeMsg
	case SEComparator:
		return e.ComparatorMsg
	case SEUnexpectedPass:
		return "expected the example to fail, but it passed"
	case SEHandler:
		return e.Handler.Message
	case SERelease:
		if len(e.Released) == 1 {
			return "releasing the example's state failed: " + e.Released[0].Error()
		}
		lines := make([]string, len(e.Released))
		for i, r := range e.Released {
			lines[i] = "  - " + r.Error()
		}
		return fmt.Sprintf("releasing the example's state failed %d times:\n%s", len(e.Released), strings.Join(lines, "\n"))
	}
	return ""
}

// cellMismatchError builds a SECellMismatch StepError.
func cellMismatchError(cells []CellMismatch) StepError {
	return StepError{Kind: SECellMismatch, Cells: cells}
}

func comparatorError(msg string) StepError {
	return StepError{Kind: SEComparator, ComparatorMsg: msg}
}

func returnShapeError(msg string) StepError {
	return StepError{Kind: SEReturnShape, ReturnShapeMsg: msg}
}

func handlerStepError(he HandlerError) StepError {
	return StepError{Kind: SEHandler, Handler: he}
}

// FailureLocation is where a failure points in the .md. Line is the anchor's
// start line (all a rendered frame can show); Anchor is its full offset range,
// so a renderer can underline the failing step instead of its whole line.
type FailureLocation struct {
	Label  string
	Path   string
	Line   int
	Anchor AnchorRange
}

// StepFailure is a caught step failure plus its (optional) source location.
//
// ReleaseErrors are the errors raised while releasing the example's state (ADR
// 0021), reported IN ADDITION to Error, never instead of it. When the example's
// steps passed and only its release failed, Error is an SERelease holding the
// same errors, and there is no Location.
type StepFailure struct {
	Error         StepError
	Location      *FailureLocation
	ReleaseErrors []error
}

// FailureError is a StepFailure seen as a Go error — what a release reads as
// the example's failure (ADR 0021). Its message is the failure's message.
type FailureError struct {
	Failure StepFailure
}

func (e *FailureError) Error() string { return e.Failure.Error.Message() }

// ToExampleFailures is what a failed example reports in its run result:
// failure for what failed in its steps, releaseFailures for what failed while
// releasing its state (ADR 0021). An example whose steps passed and whose
// release failed has only releaseFailures. A release error has no step, so its
// line is firstLine, the example's first line in this oath.
func ToExampleFailures(failure StepFailure, oathPath string, firstLine int) (*ExampleFailure, []ExampleFailure) {
	var own *ExampleFailure
	if failure.Error.Kind != SERelease {
		f := ToFailure(failure, oathPath, firstLine)
		own = &f
	}
	var released []ExampleFailure
	for _, err := range failure.ReleaseErrors {
		released = append(released, ExampleFailure{
			Line:    firstLine,
			Message: err.Error(),
			Stack:   fmt.Sprintf("%+v", err),
		})
	}
	return own, released
}

// bareFailure is a failure with no attached location (fallback-line path).
func bareFailure(error StepError) StepFailure {
	return StepFailure{Error: error}
}

// ToFailure turns a caught step failure into the ExampleResult.failure payload
// — port of failure.ts / failure.rs. fallbackLine is used when the failure
// carries no location for oathPath, i.e. it never passed through one of that
// oath's steps.
func ToFailure(failure StepFailure, oathPath string, fallbackLine int) ExampleFailure {
	line := fallbackLine
	var anchor *AnchorRange
	// The location's path is the oath, or — for a step a reference block
	// spliced in (ADR 0016) — the document that step was written in. Either way
	// its line and anchor are the precise ones; docPath says which file they
	// address.
	var docPath string
	if here := failure.Location; here != nil {
		line = here.Line
		// The executor recorded the anchor with the location, so this is the
		// failing step's span (or the first mismatched cell's) — what a renderer
		// underlines instead of the whole line.
		a := here.Anchor
		anchor = &a
		if here.Path != oathPath {
			docPath = here.Path
		}
	}

	var cells []CellFailure
	if failure.Error.Kind == SECellMismatch {
		for _, c := range failure.Error.Cells {
			cells = append(cells, cellFailure(c))
		}
	}

	return ExampleFailure{
		Line:    line,
		Message: failure.Error.Message(),
		Stack:   renderStack(failure),
		Cells:   cells,
		Anchor:  anchor,
		DocPath: docPath,
	}
}

// renderStack is display-only: Go has no exception stack to scrape, so the
// location is rendered from structural data the way the Rust port does.
func renderStack(failure StepFailure) string {
	msg := failure.Error.Message()
	if l := failure.Location; l != nil {
		return fmt.Sprintf("%s\n    at %s (%s:%d)", msg, l.Label, l.Path, l.Line)
	}
	return msg
}

// quote mirrors JSON.stringify's quoting of the doc-string error message closely
// enough for a human-readable message (never parsed back).
// quote renders s the way JSON.stringify does in the TypeScript port.
//
// Every port quotes doc-string mismatch messages identically because the text is
// matched by substring in an `error` fence — a port that quotes differently fails a
// oath its siblings pass. Escaping only \\, " and \n is not enough: doc strings
// routinely carry tab-indented code. encoding/json is not usable here because it
// also escapes <, > and & by default.
func quote(s string) string {
	var b strings.Builder
	b.Grow(len(s) + 2)
	b.WriteByte('"')
	for _, r := range s {
		switch r {
		case '\\':
			b.WriteString("\\\\")
		case '"':
			b.WriteString("\\\"")
		case '\n':
			b.WriteString("\\n")
		case '\r':
			b.WriteString("\\r")
		case '\t':
			b.WriteString("\\t")
		case '\b':
			b.WriteString("\\b")
		case '\f':
			b.WriteString("\\f")
		default:
			if r < 0x20 {
				fmt.Fprintf(&b, "\\u%04x", r)
			} else {
				b.WriteRune(r)
			}
		}
	}
	b.WriteByte('"')
	return b.String()
}

func cellFailure(c CellMismatch) CellFailure {
	cell := CellFailure{From: c.Span.StartOffset, To: c.Span.EndOffset, Actual: c.Actual.Text, Replacement: c.Replacement}
	if file := c.ActualFile(); file != nil {
		cell.MediaType = file.MediaType
	}
	if c.Difference != nil {
		difference := &CellDifference{Summary: c.Difference.Summary}
		if c.Difference.File != nil {
			difference.Path = c.Difference.File.Path
			difference.MediaType = c.Difference.File.MediaType
		}
		cell.Difference = difference
	}
	return cell
}

// ProducedFiles are the files a failure produced (ADR 0023): each mismatched
// image's actual side, and the picture of its difference when there is one.
// The shell writes them, relative to the project.
func ProducedFiles(failure StepFailure) []FileContent {
	if failure.Error.Kind != SECellMismatch {
		return nil
	}
	var files []FileContent
	for _, c := range failure.Error.Cells {
		if file := c.ActualFile(); file != nil {
			files = append(files, *file)
		}
		if c.Difference != nil && c.Difference.File != nil {
			files = append(files, *c.Difference.File)
		}
	}
	return files
}
