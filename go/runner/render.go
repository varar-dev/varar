package runner

import (
	"fmt"
	"strings"

	"github.com/varar-dev/varar/go/core"
)

// RenderFailure is a pure human-readable rendering of a step failure, anchored
// to the .md; it reuses the core diff payloads.
func RenderFailure(failure core.StepFailure, _source, path string) string {
	switch failure.Error.Kind {
	case core.SECellMismatch:
		lines := []string{fmt.Sprintf("Cell mismatch in %s:", path)}
		for _, cell := range failure.Error.Cells {
			difference := ""
			if cell.Difference != nil {
				difference = " (" + cell.Difference.Summary + ")"
			}
			lines = append(lines, fmt.Sprintf(
				"  line %d | %s — expected: %q, actual: %q%s",
				cell.Span.StartLine, cell.Label, cell.Expected.Text, cell.Actual.Text, difference,
			))
		}
		return strings.Join(lines, "\n")
	default:
		return failure.Error.Message()
	}
}
