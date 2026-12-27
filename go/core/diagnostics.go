package core

import (
	"fmt"
	"strconv"
	"strings"
)

// Diagnostics produced by the planner — port of the subset of diagnostics.ts
// that Plan needs / diagnostics.rs.

// Severity is a diagnostic severity.
type Severity int

const (
	SeverityError Severity = iota
	SeverityWarning
	SeverityInfo
)

// DiagnosticCode is the closed set of diagnostic codes the planner produces.
// The declaration order matches the reference enum's ordinal (sort semantics).
type DiagnosticCode int

const (
	CodeAmbiguousMatch DiagnosticCode = iota
	CodeErrorFenceWithoutStep
	CodeDrift
	// Reference blocks (ADR 0016): a link that resolves to no oath, to a
	// section with no steps, to a chain that reaches itself, or to an anchor
	// that more than one heading in the target slugifies to.
	CodeReferenceNotFound
	CodeReferenceEmpty
	CodeReferenceCycle
	CodeAmbiguousAnchor
	// Tag comments (ADR 0020): one that tags nothing, and one above a
	// paragraph that merges into the example before it.
	CodeTagAttachesToNothing
	CodeTagMergesIntoExample
	// An oath that plans no example at all (#220).
	CodeOathWithoutExamples
	// An example in which every step is a stimulus (#220). Configurable: see
	// DiagnosticLevels.
	CodeExampleWithoutSensor
)

// DiagnosticLevel is how loudly a configurable diagnostic is reported: not at
// all, as a warning (authoring tools show it, a run ignores it), or as an error
// (a run fails on it, as on any plan error).
type DiagnosticLevel string

const (
	LevelOff   DiagnosticLevel = "off"
	LevelWarn  DiagnosticLevel = "warn"
	LevelError DiagnosticLevel = "error"
)

// DiagnosticLevels is the level of each configurable diagnostic, by the code's
// wire name: the `diagnostics` object of varar.config.json. Sparse — a code
// left out (and so a nil map) has its default level.
type DiagnosticLevels map[string]DiagnosticLevel

// defaultDiagnosticLevels holds the codes `diagnostics` may name, and the level
// each has when left out. The one place a default level is written down.
var defaultDiagnosticLevels = DiagnosticLevels{
	"example-without-sensor": LevelWarn,
}

// DefaultDiagnosticLevels is the codes `diagnostics` may name and the level
// each has when left out. A fresh map: the caller may keep or change it.
func DefaultDiagnosticLevels() DiagnosticLevels {
	out := make(DiagnosticLevels, len(defaultDiagnosticLevels))
	for code, level := range defaultDiagnosticLevels {
		out[code] = level
	}
	return out
}

// levelOf is the configured level of code, or its default when levels leaves
// it out.
func (levels DiagnosticLevels) levelOf(code DiagnosticCode) DiagnosticLevel {
	name := code.String()
	if level, ok := levels[name]; ok {
		return level
	}
	return defaultDiagnosticLevels[name]
}

// Diagnostic is one diagnostic: its code, severity, the human-readable message
// (worded as in diagnostics.ts, so a failing run reads the same in every port)
// and the source span it points at.
type Diagnostic struct {
	Code     DiagnosticCode
	Severity Severity
	Message  string
	Span     Span
}

// String is the diagnostic code's wire name, e.g. "reference-not-found".
func (code DiagnosticCode) String() string { return diagnosticCodeString(code) }

// Candidate is one step definition an ambiguous sentence matched.
type Candidate struct {
	Expression string
	SourceFile string
	SourceLine int
}

// ambiguousMatch builds an ambiguous-match diagnostic pointing at span.
func ambiguousMatch(text string, span Span, candidates []Candidate) Diagnostic {
	lines := make([]string, len(candidates))
	for i, c := range candidates {
		lines[i] = fmt.Sprintf("  '%s'    at %s:%d", c.Expression, c.SourceFile, c.SourceLine)
	}
	return Diagnostic{
		Code: CodeAmbiguousMatch, Severity: SeverityError, Span: span,
		Message: fmt.Sprintf("Ambiguous step: \"%s\"\nMatched by:\n%s", text, strings.Join(lines, "\n")),
	}
}

// errorFenceWithoutStep builds an error-fence-without-step diagnostic.
func errorFenceWithoutStep(span Span) Diagnostic {
	return Diagnostic{
		Code: CodeErrorFenceWithoutStep, Severity: SeverityError, Span: span,
		Message: "This `error` fence marks the example as expected-to-fail, but the example has no step to run.",
	}
}

// referenceNotFound: a reference block points at an oath the workspace does not
// hold. Never prose — a link-only block that resolves to nothing has no other
// reading, so it fails the run rather than degrading silently (ADR 0016).
func referenceNotFound(text, path string, span Span) Diagnostic {
	return Diagnostic{
		Code: CodeReferenceNotFound, Severity: SeverityError, Span: span,
		Message: fmt.Sprintf("Reference to \"%s\" points at \"%s\", which is not an oath in this workspace.\n", text, path) +
			"Check the path, and that the file is matched by the `docs` globs in varar.config.json.",
	}
}

// referenceEmpty: the referenced document exists but the section contributes no
// steps — a mistyped anchor, or a section that is pure prose.
func referenceEmpty(text, path, slug string, span Span) Diagnostic {
	where := path
	if slug != "" {
		where = path + "#" + slug
	}
	return Diagnostic{
		Code: CodeReferenceEmpty, Severity: SeverityError, Span: span,
		Message: fmt.Sprintf("Reference to \"%s\" resolves to \"%s\", which contributes no steps.\n", text, where) +
			"Check the heading the anchor names, and that its section contains a matching paragraph.",
	}
}

// referenceCycle: references nest to any depth, so a chain that reaches a
// section already on it is reported rather than recursed into.
func referenceCycle(chain []string, span Span) Diagnostic {
	return Diagnostic{
		Code: CodeReferenceCycle, Severity: SeverityError, Span: span,
		Message: "Reference cycle: " + strings.Join(chain, " → ") + ".",
	}
}

// ambiguousAnchor: the referenced document has more than one heading whose
// anchor is the slug, so the link could mean either section. Reported rather
// than guessed (GitHub would suffix the second `-1`; a reference never does).
// headingLines are the 1-based source lines of the colliding headings.
func ambiguousAnchor(text, path, slug string, headingLines []int, span Span) Diagnostic {
	lines := make([]string, len(headingLines))
	for i, line := range headingLines {
		lines[i] = strconv.Itoa(line)
	}
	return Diagnostic{
		Code: CodeAmbiguousAnchor, Severity: SeverityError, Span: span,
		Message: fmt.Sprintf("Reference to \"%s\" is ambiguous: \"%s\" has %d headings with the anchor \"#%s\" (lines %s).\n",
			text, path, len(headingLines), slug, strings.Join(lines, ", ")) +
			"Rename the headings so each has an anchor of its own.",
	}
}

// tagAttachesToNothing: a tag comment (ADR 0020) whose next block is not a
// heading or a paragraph that belongs to an example. An error, because a
// selection by tag would quietly shrink by the examples its author meant to tag.
func tagAttachesToNothing(span Span) Diagnostic {
	return Diagnostic{
		Code: CodeTagAttachesToNothing, Severity: SeverityError, Span: span,
		Message: "This tag comment tags nothing: put it directly above a heading, or above a paragraph that is an example.",
	}
}

// tagCoversNoExample: a tag comment above a heading whose section, subsections
// included, holds no example. It tags nothing just as one above prose does, and
// gets the same code: the section was declared to hold examples and none of its
// paragraphs runs (#220).
func tagCoversNoExample(span Span) Diagnostic {
	return Diagnostic{
		Code: CodeTagAttachesToNothing, Severity: SeverityError, Span: span,
		Message: "This tag comment tags nothing: there is no example in what it covers.",
	}
}

// oathWithoutExamples: an oath the planner found no example in — a spec written
// ahead of its steps, or a document that is not an oath at all. Not reported
// when a reference runs the oath's paragraphs elsewhere, or when another error
// already explains why nothing was planned.
func oathWithoutExamples(span Span) Diagnostic {
	return Diagnostic{
		Code: CodeOathWithoutExamples, Severity: SeverityError, Span: span,
		Message: "This oath has no example: no sentence in it matches a step. " +
			"Write the steps, or leave the file out of the `docs` globs in varar.config.json.",
	}
}

// exampleWithoutSensor: an example in which every step is a stimulus (#220). It
// checks nothing but that its steps don't throw; usually the sentence that
// states the outcome matches no step, so it is prose and the example passes
// while asserting less than it says. A warning or an error, as
// varar.config.json's `diagnostics` says (a warning when it says nothing).
func exampleWithoutSensor(span Span, severity Severity) Diagnostic {
	return Diagnostic{
		Code: CodeExampleWithoutSensor, Severity: severity, Span: span,
		Message: "This example has no sensor, so it checks nothing but that its steps don't throw. " +
			"Write a sensor for the outcome it describes.",
	}
}

// tagMergesIntoExample: a tag comment above a paragraph that joins the example
// already open — a comment is not a delimiter, so the two paragraphs are one
// example. The tags still apply to that whole example; the author most likely
// forgot a `---`.
func tagMergesIntoExample(span Span) Diagnostic {
	return Diagnostic{
		Code: CodeTagMergesIntoExample, Severity: SeverityWarning, Span: span,
		Message: "This tag comment is above a paragraph that continues the example before it, so it tags that whole example. " +
			"Add a `---` or a heading above the comment to start a new example.",
	}
}
