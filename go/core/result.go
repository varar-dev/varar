package core

// Run-result records — port of result.ts / result.rs / result.py. The
// persisted .varar/<oathPath>.json file (.varar/<group>/<oathPath>.json for a
// run that picked a group) is a serialized OathResults, read by
// the language server to place run diagnostics in the editor (ADR 0014).
//
// The JSON tags are the contract: they match the TypeScript field names
// exactly, and `omitempty` keeps the optional members absent (not null) when
// they do not apply, so a reader that predates them still parses the file.

// CellFailure is one mismatched CELL as a source-offset range plus the runtime
// value. From/To are absolute UTF-16 source offsets; To is exclusive.
type CellFailure struct {
	From   int    `json:"from"`
	To     int    `json:"to"`
	Actual string `json:"actual"`
	// Replacement is the exact text to put between From and To for the cell to
	// pass (ADR 0024). Nil when the producer cannot say it in the oath's
	// notation, and for a file, which is accepted by copying it.
	Replacement *string `json:"replacement,omitempty"`
	// MediaType is set when the actual side is a file (ADR 0023): Actual is
	// then its path, relative to the directory the oath path is relative to.
	MediaType string `json:"mediaType,omitempty"`
	// Difference is how the two sides differ.
	Difference *CellDifference `json:"difference,omitempty"`
}

// CellDifference is how a cell's two sides differ: in words, and optionally as
// a file (a picture of the difference between two images).
type CellDifference struct {
	Summary   string `json:"summary"`
	Path      string `json:"path,omitempty"`
	MediaType string `json:"mediaType,omitempty"`
}

// AnchorRange is where a failure points in the source: an offset range, To
// exclusive. The failing step's match span, or the first mismatched cell's
// span (the anchor rule). This is what lets a renderer underline the step that
// failed rather than the whole line it sits on.
type AnchorRange struct {
	From int `json:"from"`
	To   int `json:"to"`
}

// ExampleStatus is an example's run outcome, serialized as the TypeScript
// string-literal union it mirrors.
type ExampleStatus string

const (
	StatusPassed ExampleStatus = "passed"
	StatusFailed ExampleStatus = "failed"
	// StatusSkipped: the run picked a group this example is not in (ADR 0020).
	// It did not run, and has neither Failure nor ReleaseFailures.
	StatusSkipped ExampleStatus = "skipped"
)

// ExampleFailure is the failure payload of a failed ExampleResult. Cells and
// Anchor are nil when they do not apply; Stack is deliberately runtime-shaped
// (no consumer parses it).
type ExampleFailure struct {
	Line    int           `json:"line"`
	Message string        `json:"message"`
	Stack   string        `json:"stack"`
	Cells   []CellFailure `json:"cells,omitempty"`
	Anchor  *AnchorRange  `json:"anchor,omitempty"`
	// DocPath is the document Line, Cells and Anchor are offsets INTO. Empty —
	// the overwhelming majority — means the oath itself. Set only when the
	// failing step was spliced in from another oath by a reference block (ADR
	// 0016): its spans belong to that document, and a renderer that placed them
	// in this one would underline whatever text sat at those offsets.
	DocPath string `json:"docPath,omitempty"`
}

// ReferencedDocument is an oath other than this one that contributed steps to
// the run, with its source hash as run (ADR 0016).
type ReferencedDocument struct {
	Path       string `json:"path"`
	SourceHash string `json:"sourceHash"`
}

// ExampleResult is the run result for one BDD example. Lines are the 1-based
// source lines of its steps IN THIS OATH (the editor's line-wash anchors) — a
// step spliced in from another oath contributes none, because its line is not
// in this file.
type ExampleResult struct {
	Name   string        `json:"name"`
	Status ExampleStatus `json:"status"`
	Lines  []int         `json:"lines"`
	// Failure is what failed in the example's steps: nil when they passed —
	// also when only releasing the state failed.
	Failure *ExampleFailure `json:"failure,omitempty"`
	// ReleaseFailures are the errors raised while releasing the example's state
	// (ADR 0021), reported in addition to Failure, never instead of it. A
	// release error has no step, so its Line is the example's first line and it
	// has no Cells, Anchor or DocPath. Status is failed when Failure is set or
	// this is non-empty.
	ReleaseFailures []ExampleFailure `json:"releaseFailures,omitempty"`
}

// ResultsVersion is the run-result wire-format version this port writes.
const ResultsVersion = 3

// OathResults is the persisted run result for one oath file. OathPath uses
// POSIX separators and is relative to the workspace root; SourceHash is
// HashSource over the oath as it was run, so a reader can tell whether the
// offsets still apply to the buffer in front of it.
type OathResults struct {
	Version int `json:"version"`
	// Group is the group the run picked with VARAR_GROUP (ADR 0020). Empty —
	// and absent from the JSON — when the run ran every example.
	Group      string `json:"group,omitempty"`
	OathPath   string `json:"oathPath"`
	SourceHash string `json:"sourceHash"`
	// Documents holds every OTHER document this run's steps came from — the
	// oaths a reference block pulled steps in from (ADR 0016), with their hashes
	// as run. Omitted when no step was spliced in, which is the common case.
	Documents []ReferencedDocument `json:"documents,omitempty"`
	Examples  []ExampleResult      `json:"examples"`
}
