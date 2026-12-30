package runner

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/varar-dev/varar/go/core"
)

// The cross-port wire format of .varar/<oathPath>.json (ADR 0014). Every port
// builds this same value; the parsed result must match — see
// conformance/run-results/README.md for what that pins, and why the bundle
// goldens don't cover it.

func wireResults() core.OathResults {
	// What the oath would have to say for the fee cell to pass (ADR 0024).
	replacement := "£3.00"
	return core.OathResults{
		Version: core.ResultsVersion,
		// The run picked a group (ADR 0020). Absent from a run that ran everything.
		Group:      "browser",
		OathPath:   "varar/library.md",
		SourceHash: "fnv1a:1622dfca",
		Documents: []core.ReferencedDocument{
			{Path: "varar/shared/loans.md", SourceHash: "fnv1a:2f0e1d3c"},
		},
		Examples: []core.ExampleResult{
			{
				Name:   "Maya borrowed *Emma*, due back on June 1, 2026",
				Status: core.StatusPassed,
				Lines:  []int{3, 4},
			},
			{
				Name:   "Ben borrowed *Dune* for £2.50 & kept it",
				Status: core.StatusFailed,
				Lines:  []int{13, 14},
				Failure: &core.ExampleFailure{
					Line:    14,
					Message: "expected £2.50 but was £3.00\nand the library <refused>",
					Stack:   "<stack>",
					Cells:   []core.CellFailure{{From: 71, To: 77, Actual: "£3.00", Replacement: &replacement}},
					Anchor:  &core.AnchorRange{From: 60, To: 90},
				},
			},
			{
				Name:   "Noor borrowed *Kindred*",
				Status: core.StatusFailed,
				Lines:  []int{8, 9},
				Failure: &core.ExampleFailure{
					Line:    9,
					Message: "expected the library to refuse",
					Stack:   "<stack>",
				},
			},
			{
				// A failure inside a section this oath referenced (ADR 0016):
				// every offset is into varar/shared/loans.md, named by docPath
				// and hashed in documents. Lines holds only this oath's own.
				Name:   "An overdue loan blocks a new one",
				Status: core.StatusFailed,
				Lines:  []int{20},
				Failure: &core.ExampleFailure{
					Line:    6,
					Message: "expected 3 but was 2",
					Stack:   "<stack>",
					Cells:   []core.CellFailure{{From: 41, To: 42, Actual: "2"}},
					Anchor:  &core.AnchorRange{From: 41, To: 42},
					DocPath: "varar/shared/loans.md",
				},
			},
			{
				// Its steps passed, but releasing its state failed (ADR 0021):
				// no failure, only releaseFailures, on the example's first line.
				Name:   "Kai borrowed *Beloved*",
				Status: core.StatusFailed,
				Lines:  []int{24, 25},
				ReleaseFailures: []core.ExampleFailure{
					{Line: 24, Message: "the server did not stop", Stack: "<stack>"},
				},
			},
			{
				// Its own failure first, then every release error beside it.
				Name:   "Ida borrowed *Middlemarch*",
				Status: core.StatusFailed,
				Lines:  []int{28},
				Failure: &core.ExampleFailure{
					Line:    28,
					Message: "expected the library to agree",
					Stack:   "<stack>",
				},
				ReleaseFailures: []core.ExampleFailure{
					{Line: 28, Message: "the page did not close", Stack: "<stack>"},
					{Line: 28, Message: "the server did not stop", Stack: "<stack>"},
				},
			},
			{
				// Not in the picked group (ADR 0020): it did not run, so it has
				// neither failure nor releaseFailures.
				Name:   "Lea borrowed *Persuasion*",
				Status: core.StatusSkipped,
				Lines:  []int{31, 32},
			},
			{
				// An image that differs (ADR 0023): the cell's actual side is a
				// file the run produced, and so is the picture of the difference.
				Name:   "The reading room looks like this",
				Status: core.StatusFailed,
				Lines:  []int{35, 37},
				Failure: &core.ExampleFailure{
					Line:    35,
					Message: "image: expected varar/images/reading-room.png but was .varar/artifacts/varar/library.md/37-actual.png (128 of 4480 pixels differ)",
					Stack:   "<stack>",
					Cells: []core.CellFailure{{
						From: 120, To: 162,
						Actual:    ".varar/artifacts/varar/library.md/37-actual.png",
						MediaType: "image/png",
						Difference: &core.CellDifference{
							Summary:   "128 of 4480 pixels differ",
							Path:      ".varar/artifacts/varar/library.md/37-difference.png",
							MediaType: "image/png",
						},
					}},
					Anchor: &core.AnchorRange{From: 120, To: 162},
				},
			},
			{
				// A difference in words alone.
				Name:   "The floor plan looks like this",
				Status: core.StatusFailed,
				Lines:  []int{41, 43},
				Failure: &core.ExampleFailure{
					Line:    41,
					Message: "image: expected varar/images/floor-plan.svg but was .varar/artifacts/varar/library.md/43-actual.svg (the files differ)",
					Stack:   "<stack>",
					Cells: []core.CellFailure{{
						From: 200, To: 240,
						Actual:     ".varar/artifacts/varar/library.md/43-actual.svg",
						MediaType:  "image/svg+xml",
						Difference: &core.CellDifference{Summary: "the files differ"},
					}},
					Anchor: &core.AnchorRange{From: 200, To: 240},
				},
			},
		},
	}
}

func TestWireFormatMatchesTheCrossPortFixture(t *testing.T) {
	root := t.TempDir()
	if _, err := WriteOathResults(root, wireResults()); err != nil {
		t.Fatalf("write: %v", err)
	}
	written, err := os.ReadFile(ResultFilePath(root, "browser", "varar/library.md"))
	if err != nil {
		t.Fatalf("read back: %v", err)
	}
	expected, err := os.ReadFile(filepath.Join("..", "..", "conformance", "run-results", "expected.json"))
	if err != nil {
		t.Fatalf("read fixture: %v", err)
	}
	// By CONTENT: the file has to SAY the same thing in every port — field names,
	// the shapes, and an optional member absent rather than null.
	got, err := core.ParseJSONValue(string(written))
	if err != nil {
		t.Fatalf("written file is not valid JSON: %v", err)
	}
	want, err := core.ParseJSONValue(string(expected))
	if err != nil {
		t.Fatalf("fixture is not valid JSON: %v", err)
	}
	if !core.ValueEqual(got, want) {
		t.Errorf("wire format differs from the fixture\n--- got ---\n%s\n--- want ---\n%s", written, expected)
	}
}
