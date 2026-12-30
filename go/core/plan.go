package core

import (
	"fmt"
	"math"
	"regexp"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"
)

// The planner — port of plan.ts / plan.rs. Plans each text-bearing block via the
// matcher, lifts block offsets to source spans, attaches trailing table/fence
// nodes, handles the ```error``` fence, expands header-bound tables into one
// example per row, and collects diagnostics.

// ExecutionPlan is the result of planning a whole Doc.
type ExecutionPlan struct {
	Doc         Doc
	Examples    []PlannedExample
	Diagnostics []Diagnostic
	// Consumed holds the spans of the candidate paragraphs left out because a
	// reference block consumes the section they sit in (ADR 0016) — from this
	// document or another. They run where they are referenced, not here, so
	// drift treats them as neither live nor drifted (#117).
	Consumed []Span
}

// PlannedExample is one matched-and-runnable example.
type PlannedExample struct {
	// Name is what a report shows (ADR 0017): the innermost heading,
	// `heading › first sentence` when several examples share it, numbered when
	// still equal. Presentation only — never an identity.
	Name string
	// Key is the example's identity: its first paragraph's normalised text (see
	// deriveExampleKey). Stable under heading edits and renumbering.
	Key        string
	ScopeStack []string
	Span       Span
	Steps      []PlannedStep
	// Tags are the example's tags (ADR 0020): those of the paragraphs it is
	// made of, of the sections enclosing it and of the oath — sorted,
	// de-duplicated. Not part of its name or key: adding or removing a tag is
	// never drift.
	Tags                 []string
	HeaderBinding        *HeaderBinding
	RowChecks            []RowCheck // nil = not a row-bound example
	ExpectedOutcome      *string
	ExpectedErrorMessage *string
}

// HeaderBinding is the binding paragraph shared by every row of a header-bound table.
type HeaderBinding struct {
	MatchSpan  Span
	ParamSpans []Span
	StepDef    *StepRegistration
}

// PlannedStep is one matched step: text, source span, captured-parameter spans,
// args, and attachments. Formats aligns 1:1 with Args.
type PlannedStep struct {
	Text       string
	MatchSpan  Span
	ParamSpans []Span
	// ParamTexts is the notation each parameter matched, sliced at plan time
	// from the document the step was WRITTEN in. Consumers must use it rather
	// than slicing the running oath's source: a step a reference block spliced
	// in (ADR 0016) has spans in a different document.
	ParamTexts []string
	// DocPath is set only on such a spliced step: the document its spans belong
	// to. Empty means the example's own document.
	DocPath   string
	StepDef   *StepRegistration
	Args      []Value
	Formats   []FormatFn
	DataTable *Table
	DocString *Fence
	// Image is the image block after the step (ADR 0023): the last argument of
	// the handler, and for a sensor its last comparison slot.
	Image *PlannedImage
}

// PlannedImage is an image block as planned. Path is the file from the
// workspace root — the target resolved against the oath; the root is the
// directory varar.config.json is in, and a path that starts with `../` climbs
// out of it. Path is "" when the target is not a relative file, MediaType ""
// when the extension does not say; either fails the step when it runs. Span is
// the target as written: where a mismatch is anchored. Comparator is the
// project's comparator for MediaType, resolved here like a step's definition
// is; nil when the project registered none for it.
type PlannedImage struct {
	Target     string
	Path       string
	HasPath    bool
	MediaType  string
	Alt        string
	Title      *string
	Span       Span
	Comparator *ComparatorRegistration
}

var (
	whitespaceRE = regexp.MustCompile(`\s+`)
)

// Plan plans doc against registry. Port of plan().
//
// Two phases (ADR 0012, ADR 0022). Phase 1 plans each candidate paragraph
// independently into a "unit" (ambiguity / error-fence diagnostics,
// header-bound rows, attachments, final steps). Phase 2 groups adjacent
// candidates into examples: a matching candidate starts a new example, unless
// the candidate before it leaves the example open — one that ends with a table
// or doc string, a reference block, or a list item when this one is a list
// item too. A reference block itself always joins the open example. A heading
// or `---` between two candidates always starts a new one; a non-matching
// candidate (prose) is a delimiter that closes the open example and is
// dropped; a header-bound candidate stays standalone.
//
// Every configurable diagnostic has its default level; PlanWithLevels takes
// the levels varar.config.json's `diagnostics` gives.
func Plan(doc Doc, registry Registry, workspace OathWorkspace) ExecutionPlan {
	return PlanWithLevels(doc, registry, workspace, nil)
}

// PlanWithLevels is Plan with the level of each configurable diagnostic:
// varar.config.json's `diagnostics`. A code left out has its default level.
func PlanWithLevels(doc Doc, registry Registry, workspace OathWorkspace, levels DiagnosticLevels) ExecutionPlan {
	diagnostics := []Diagnostic{}
	ctx := newPlanContext(registry)

	// A section another oath references stops being a standalone example: it
	// runs where it is referenced, not here (ADR 0016).
	consumed := func(ex Example) bool {
		if workspace.Referenced[SectionKey(doc.Path, "")] {
			return true
		}
		for _, h := range ex.ScopeStack {
			if workspace.Referenced[SectionKey(doc.Path, Slugify(h))] {
				return true
			}
		}
		return false
	}

	// Phase 1: plan each candidate paragraph independently.
	units := make([]candidateUnit, 0, len(doc.Examples))
	consumedSpans := []Span{}
	for index, ex := range doc.Examples {
		if consumed(ex) {
			consumedSpans = append(consumedSpans, ex.Span)
			continue
		}
		unit := planCandidate(ex, doc, ctx, &diagnostics)
		unit.index = index
		units = append(units, unit)
	}

	// ADR 0020: the candidates a tag comment sits directly above, and that
	// comment's span, to report a tag that ends up tagging nothing or merging
	// into the example before it.
	taggedBy := map[int]Span{}
	for _, c := range doc.TagComments {
		if c.Target == TagTargetNothing {
			diagnostics = append(diagnostics, tagAttachesToNothing(c.Span))
		}
		if c.Target == TagTargetExample && c.Example != nil {
			taggedBy[*c.Example] = c.Span
		}
	}

	// Phase 2: group adjacent candidates into examples. A matching candidate
	// starts a new example, unless the candidate before it leaves the example
	// open (ADR 0022).
	var examples []PlannedExample
	var open *mergedExample
	// What the last candidate of the open example lets join it.
	carry := carryNone
	joins := func(unit candidateUnit) bool {
		return open != nil &&
			!unit.precededByDelimiter &&
			(carry == carryAny || (carry == carryList && unit.listItem))
	}
	flush := func() {
		if open != nil {
			examples = append(examples, finishMerged(open, ctx.indexOf(doc)))
			open = nil
		}
		carry = carryNone
	}
	for _, unit := range units {
		tagSpan, tagged := taggedBy[unit.index]
		if unit.headerBound {
			flush()
			examples = append(examples, unit.rows...)
			continue
		}
		if unit.reference != nil {
			// Splice the referenced section's steps in at this position. Only
			// the reference block itself is subject to the delimiter rule;
			// everything it splices in belongs to the same sequence, so a
			// section of several paragraphs stays one example.
			for i, spliced := range resolveReference(unit, doc, ctx, workspace, &diagnostics, nil) {
				var current *mergedExample
				if open != nil && (i > 0 || !unit.precededByDelimiter) {
					mergeInto(open, spliced, true)
					if i == 0 {
						// The reference block's own tags join the open example.
						open.tags = unionTags(open.tags, unit.tags)
						if tagged {
							diagnostics = append(diagnostics, tagMergesIntoExample(tagSpan))
						}
					}
					current = open
				} else {
					flush()
					current = startMerged(spliced)
					// An example that OPENS with a reference is keyed by its
					// own first matching paragraph, not by the section it
					// pulls in — and it sits under THIS document's headings,
					// not the section's.
					current.keyFromReference = true
					current.scopeStack = unit.scopeStack
					current.startOffset = unit.span.StartOffset
					// A referenced section lends its steps, not its tags.
					current.tags = unit.tags
					open = current
				}
				// A spliced unit's span is in the referenced document; the
				// example's span is in this one. It ends at the reference
				// block until a later paragraph of the example's own extends
				// it.
				current.endOffset = unit.span.EndOffset
			}
			// An example goes on after a reference block, whatever it spliced in.
			if open != nil {
				carry = carryAny
			}
			continue
		}
		if !unit.matched {
			// Prose paragraph — a delimiter. Drop it and end the open example.
			// A tag comment above it tags nothing.
			if tagged {
				diagnostics = append(diagnostics, tagAttachesToNothing(tagSpan))
			}
			flush()
			continue
		}
		if open != nil && joins(unit) {
			mergeInto(open, unit, false)
			if tagged {
				diagnostics = append(diagnostics, tagMergesIntoExample(tagSpan))
			}
		} else {
			flush()
			open = startMerged(unit)
		}
		switch {
		case unit.attached:
			carry = carryAny
		case unit.listItem:
			carry = carryList
		default:
			carry = carryNone
		}
	}
	flush()

	// A tag comment above a heading tags a section; one that covers no example
	// tags nothing (#220). A section a reference consumes runs where it is
	// referenced, so its candidates still count as covered.
	starts := make([]int, 0, len(examples)+len(consumedSpans))
	for _, ex := range examples {
		starts = append(starts, ex.Span.StartOffset)
	}
	for _, span := range consumedSpans {
		starts = append(starts, span.StartOffset)
	}
	for _, c := range doc.TagComments {
		if c.Target != TagTargetSection {
			continue
		}
		from, to := sectionRange(doc, c.Span.EndOffset)
		covered := false
		for _, offset := range starts {
			if from <= offset && offset < to {
				covered = true
				break
			}
		}
		if !covered {
			diagnostics = append(diagnostics, tagCoversNoExample(c.Span))
		}
	}

	// A table or fence that doesn't attach to a step is just Markdown content,
	// not a mistake — it produces no diagnostic.

	// An oath that plans nothing is an error (#220) — unless a reference runs
	// its paragraphs elsewhere, or another error already explains why.
	if len(examples) == 0 && len(consumedSpans) == 0 && !hasError(diagnostics) {
		diagnostics = append(diagnostics, oathWithoutExamples(anchorSpan(doc)))
	}

	diagnostics = append(diagnostics, examplesWithoutSensor(examples, diagnostics, levels)...)

	return ExecutionPlan{
		Doc:         doc,
		Examples:    nameExamples(examples),
		Diagnostics: diagnostics,
		Consumed:    consumedSpans,
	}
}

// sectionRange is the offsets a section spans: from the first heading at or
// after offset to the next heading of the same or a higher level, or the end of
// the document.
func sectionRange(doc Doc, offset int) (int, int) {
	for i, heading := range doc.Headings {
		if heading.Span.StartOffset < offset {
			continue
		}
		for _, later := range doc.Headings[i+1:] {
			if later.Level <= heading.Level {
				return heading.Span.StartOffset, later.Span.StartOffset
			}
		}
		return heading.Span.StartOffset, math.MaxInt
	}
	return offset, offset
}

// examplesWithoutSensor reports every example in which each step is a stimulus
// (#220), at the configured level. Not reported for an expected-to-fail
// example, whose failure is the outcome, or while the oath has an error: an
// ambiguous sentence is not planned, and it may be the sensor. A step with no
// role settles nothing, so an example holding one is left alone. The rows of a
// header-bound table share one diagnostic, at their binding paragraph.
func examplesWithoutSensor(examples []PlannedExample, diagnostics []Diagnostic, levels DiagnosticLevels) []Diagnostic {
	level := levels.levelOf(CodeExampleWithoutSensor)
	if level == LevelOff || hasError(diagnostics) {
		return nil
	}
	severity := SeverityWarning
	if level == LevelError {
		severity = SeverityError
	}
	var out []Diagnostic
	seen := map[int]bool{}
	for _, ex := range examples {
		if ex.ExpectedOutcome != nil && *ex.ExpectedOutcome == "fail" {
			continue
		}
		if !everyStepIsAStimulus(ex.Steps) {
			continue
		}
		span := ex.Span
		if ex.HeaderBinding != nil {
			span = ex.HeaderBinding.MatchSpan
		}
		if seen[span.StartOffset] {
			continue
		}
		seen[span.StartOffset] = true
		out = append(out, exampleWithoutSensor(span, severity))
	}
	return out
}

func everyStepIsAStimulus(steps []PlannedStep) bool {
	for _, step := range steps {
		if step.StepDef == nil || step.StepDef.Kind == nil || *step.StepDef.Kind != Stimulus {
			return false
		}
	}
	return true
}

func hasError(diagnostics []Diagnostic) bool {
	for _, d := range diagnostics {
		if d.Severity == SeverityError {
			return true
		}
	}
	return false
}

// anchorSpan is where a diagnostic about the whole oath points: its first
// heading, else its first paragraph, else the start of the file.
func anchorSpan(doc Doc) Span {
	if len(doc.Headings) > 0 {
		return doc.Headings[0].Span
	}
	if len(doc.Examples) > 0 {
		return doc.Examples[0].Span
	}
	return Span{StartOffset: 0, EndOffset: 0, StartLine: 1, StartCol: 1, EndLine: 1, EndCol: 1}
}

// nameExamples names every example of one oath, in document order (ADR 0017
// §1). A header-bound row keeps its cell name. Any other example is named by its
// innermost heading when it is the only example under that heading chain, by
// `heading › first sentence` when it shares the chain, and by its first
// sentence when no heading encloses it. Names still equal after that get
// ` (2)`, ` (3)` … in document order.
func nameExamples(examples []PlannedExample) []PlannedExample {
	chainOf := func(ex PlannedExample) string { return strings.Join(ex.ScopeStack, "\x00") }
	sharing := map[string]int{}
	for _, ex := range examples {
		if ex.HeaderBinding == nil {
			sharing[chainOf(ex)]++
		}
	}
	seen := map[string]int{}
	out := make([]PlannedExample, len(examples))
	for i, ex := range examples {
		base := ex.Name
		if ex.HeaderBinding == nil {
			base = baseName(ex, sharing[chainOf(ex)])
		}
		seen[base]++
		if n := seen[base]; n == 1 {
			ex.Name = base
		} else {
			ex.Name = fmt.Sprintf("%s (%d)", base, n)
		}
		out[i] = ex
	}
	return out
}

func baseName(ex PlannedExample, sharingChain int) string {
	if len(ex.ScopeStack) == 0 {
		return firstSentence(ex.Key)
	}
	heading := ex.ScopeStack[len(ex.ScopeStack)-1]
	if sharingChain > 1 {
		return heading + " \u203a " + firstSentence(ex.Key)
	}
	return heading
}

// firstSentence is the first sentence of an example's key, split as steps are,
// without its terminator.
func firstSentence(key string) string {
	first := key
	if sentences := splitSentences(key); len(sentences) > 0 {
		first = sentences[0].text
	}
	if r, size := utf8.DecodeLastRuneInString(first); size > 0 && (r == '.' || r == '!' || r == '?') {
		first = first[:len(first)-size]
	}
	return first
}

// planContext is what one Plan call derives once and every candidate then
// shares: the index that narrows which steps a sentence is tried against, and a
// source index per document spans are taken from — the planned one, plus any a
// reference block reaches into. Deriving either per sentence or per span is
// what made planning cost sentences × steps and spans × document length
// (varar-dev/varar#130).
type planContext struct {
	registry Registry
	steps    *stepIndex
	// indexes is keyed by document path: within one Plan call a path names one
	// document (a reference to the planned document's own path resolves to it,
	// never to the workspace's copy).
	indexes map[string]*sourceIndex
}

func newPlanContext(registry Registry) *planContext {
	return &planContext{
		registry: registry,
		steps:    newStepIndex(registry.Steps),
		indexes:  map[string]*sourceIndex{},
	}
}

// indexOf is the sourceIndex of doc's source, built the first time it is asked
// for.
func (ctx *planContext) indexOf(doc Doc) *sourceIndex {
	idx, ok := ctx.indexes[doc.Path]
	if !ok {
		idx = newSourceIndex(doc.Source)
		ctx.indexes[doc.Path] = idx
	}
	return idx
}

// mergedExample is a step-bearing candidate accumulating into one example while
// adjacent matching candidates keep merging in.
type mergedExample struct {
	key                  string
	scopeStack           []string
	startOffset          int
	endOffset            int
	steps                []PlannedStep
	tags                 []string
	expectedOutcome      *string
	expectedErrorMessage *string
	// keyFromReference is true while the key came from a spliced (referenced)
	// paragraph and is waiting to be replaced by the example's own first
	// matching paragraph.
	keyFromReference bool
}

// carry is what may join the open example after its last candidate (ADR 0022):
// any matching candidate, only a list item, or nothing.
type carry int

const (
	carryNone carry = iota
	carryList
	carryAny
)

// candidateUnit is one candidate paragraph, planned in isolation. When
// headerBound is true it carries standalone per-row examples in rows; otherwise
// it is a steps unit described by the remaining fields.
type candidateUnit struct {
	headerBound bool
	rows        []PlannedExample

	// reference is non-nil when the candidate's whole text is a link to an oath
	// section, whose steps are spliced in here (ADR 0016). Never prose, so it
	// does not close the open example.
	reference *Reference

	// index is the candidate's position in Doc.Examples, which a tag comment's
	// TagComment.Example names.
	index int
	tags  []string

	matched             bool
	precededByDelimiter bool
	// listItem: the candidate is a list item — the next item of the list joins
	// it.
	listItem bool
	// attached: a table or doc string follows the candidate's text — the next
	// matching candidate joins it.
	attached             bool
	key                  string
	scopeStack           []string
	span                 Span
	steps                []PlannedStep
	expectedOutcome      *string
	expectedErrorMessage *string
}

func startMerged(unit candidateUnit) *mergedExample {
	m := &mergedExample{
		key:         unit.key,
		scopeStack:  unit.scopeStack,
		startOffset: unit.span.StartOffset,
		endOffset:   unit.span.EndOffset,
		steps:       append([]PlannedStep{}, unit.steps...),
		tags:        unit.tags,
	}
	if unit.expectedOutcome != nil {
		v := *unit.expectedOutcome
		m.expectedOutcome = &v
	}
	if unit.expectedErrorMessage != nil {
		v := *unit.expectedErrorMessage
		m.expectedErrorMessage = &v
	}
	return m
}

func mergeInto(open *mergedExample, unit candidateUnit, fromReference bool) {
	if open.keyFromReference && !fromReference {
		open.key = unit.key
		open.scopeStack = unit.scopeStack
		open.keyFromReference = false
	}
	open.endOffset = unit.span.EndOffset
	open.steps = append(open.steps, unit.steps...)
	// A spliced paragraph's tags belong to the section it was written in.
	if !fromReference {
		open.tags = unionTags(open.tags, unit.tags)
	}
	// Any error fence in a merged part marks the whole example expected-to-fail;
	// keep the first message we see.
	if unit.expectedOutcome != nil && *unit.expectedOutcome == "fail" {
		fail := "fail"
		open.expectedOutcome = &fail
		if open.expectedErrorMessage == nil && unit.expectedErrorMessage != nil {
			v := *unit.expectedErrorMessage
			open.expectedErrorMessage = &v
		}
	}
}

func finishMerged(open *mergedExample, idx *sourceIndex) PlannedExample {
	return PlannedExample{
		// Named once the whole oath is planned (nameExamples).
		Name:                 open.key,
		Key:                  open.key,
		ScopeStack:           open.scopeStack,
		Span:                 idx.spanAt(open.startOffset, open.endOffset),
		Steps:                open.steps,
		Tags:                 open.tags,
		ExpectedOutcome:      open.expectedOutcome,
		ExpectedErrorMessage: open.expectedErrorMessage,
	}
}

// planCandidate plans a single candidate paragraph (plus its attached
// tables/fences) in isolation, appending any ambiguity / error-fence diagnostics.
// resolveReference resolves one reference block into the step-bearing units of
// the section it names, recursively: a referenced section may itself contain
// reference blocks, to any depth (ADR 0016 leaves depth to the author's
// judgement). chain carries the sections currently being resolved so a repeat is
// reported as a cycle instead of recursing forever.
func resolveReference(
	unit candidateUnit,
	from Doc,
	ctx *planContext,
	workspace OathWorkspace,
	diagnostics *[]Diagnostic,
	chain []string,
) []candidateUnit {
	ref := unit.reference
	key := SectionKey(ref.Path, ref.Slug)
	for _, seen := range chain {
		if seen == key {
			*diagnostics = append(*diagnostics, referenceCycle(append(append([]string{}, chain...), key), unit.span))
			return nil
		}
	}
	// A same-file reference resolves against the document being planned, which
	// is not necessarily in the workspace.
	target, ok := from, true
	if ref.Path != from.Path {
		target, ok = workspace.Docs[ref.Path]
	}
	if !ok {
		*diagnostics = append(*diagnostics, referenceNotFound(ref.Text, ref.Path, unit.span))
		return nil
	}
	// An anchor that more than one heading slugifies to could mean either
	// section: an error, not a guess. A whole-file reference (empty slug) is
	// never ambiguous.
	if ref.Slug != "" {
		var headingLines []int
		for _, h := range target.Headings {
			if Slugify(h.Text) == ref.Slug {
				headingLines = append(headingLines, h.Span.StartLine)
			}
		}
		if len(headingLines) > 1 {
			*diagnostics = append(*diagnostics, ambiguousAnchor(ref.Text, ref.Path, ref.Slug, headingLines, unit.span))
			return nil
		}
	}
	var out []candidateUnit
	for _, candidate := range SectionCandidates(target, ref.Slug) {
		planned := planCandidate(candidate, target, ctx, diagnostics)
		if planned.reference != nil {
			out = append(out, resolveReference(planned, target, ctx, workspace, diagnostics, append(chain, key))...)
			continue
		}
		// A header-bound table produces one example per row, which a spliced
		// step list cannot express; an `error` fence declares an outcome for an
		// example, not for a reusable fragment. Both are left out.
		if planned.headerBound || !planned.matched {
			continue
		}
		out = append(out, tagWithDoc(planned, target.Path, from.Path))
	}
	if len(out) == 0 {
		*diagnostics = append(*diagnostics, referenceEmpty(ref.Text, ref.Path, ref.Slug, unit.span))
	}
	return out
}

// tagWithDoc carries the source document's identity on every spliced step, so a
// failure in a referenced section reports spans against the file they were
// written in rather than the file being run.
func tagWithDoc(unit candidateUnit, docPath, hostPath string) candidateUnit {
	if docPath == hostPath {
		return unit
	}
	steps := make([]PlannedStep, len(unit.steps))
	for i, step := range unit.steps {
		step.DocPath = docPath
		steps[i] = step
	}
	unit.steps = steps
	return unit
}

func planCandidate(ex Example, doc Doc, ctx *planContext, diagnostics *[]Diagnostic) candidateUnit {
	// A block whose whole text is a link to an oath section is a reference, not
	// content: never matched against step definitions, and never prose.
	if len(ex.Body) > 0 && isTextBearing(ex.Body[0]) {
		if ref := ReferenceOf(textOf(ex.Body[0]), doc.Path); ref != nil {
			return candidateUnit{
				reference:           ref,
				precededByDelimiter: ex.PrecededByDelimiter,
				scopeStack:          ex.ScopeStack,
				span:                ex.Span,
				tags:                ex.Tags,
			}
		}
	}
	sourceIdx := ctx.indexOf(doc)
	hadAmbiguous := false
	body := ex.Body

	// Pass 1: plan each text-bearing block, collecting steps per body index.
	stepsByBlock := map[int][]PlannedStep{}
	for idx, block := range body {
		if !isTextBearing(block) {
			continue
		}
		text := textOf(block)
		blockHits, ambiguities := planBlock(text, ctx)
		for _, collision := range ambiguities {
			span := liftSpan(sourceIdx, block, collision.matchStart, collision.matchEnd)
			candidates := make([]Candidate, len(collision.candidates))
			for i, c := range collision.candidates {
				candidates[i] = Candidate{Expression: c.expression, SourceFile: c.stepDef.ExpressionSourceFile, SourceLine: c.stepDef.ExpressionSourceLine}
			}
			stepText := collapseSoftBreaks(newSourceIndex(text).sliceAt(collision.matchStart, collision.matchEnd))
			*diagnostics = append(*diagnostics, ambiguousMatch(stepText, span, candidates))
			hadAmbiguous = true
		}
		if !hadAmbiguous && len(blockHits) > 0 {
			textIdx := newSourceIndex(text)
			blockSteps := make([]PlannedStep, 0, len(blockHits))
			for _, h := range blockHits {
				paramSpans := make([]Span, len(h.paramSpans))
				for i, p := range h.paramSpans {
					paramSpans[i] = liftSpan(sourceIdx, block, p.start, p.end)
				}
				paramTexts := make([]string, len(h.paramSpans))
				for i, p := range h.paramSpans {
					paramTexts[i] = collapseSoftBreaks(textIdx.sliceAt(p.start, p.end))
				}
				blockSteps = append(blockSteps, PlannedStep{
					Text:       collapseSoftBreaks(textIdx.sliceAt(h.matchStart, h.matchEnd)),
					MatchSpan:  liftSpan(sourceIdx, block, h.matchStart, h.matchEnd),
					ParamSpans: paramSpans,
					ParamTexts: paramTexts,
					StepDef:    h.stepDef,
					Args:       h.args,
					Formats:    h.formats,
				})
			}
			stepsByBlock[idx] = blockSteps
		}
	}

	// Header-bound table: iterate row by row.
	var bound *headerBoundResult
	if !hadAmbiguous {
		bound = detectHeaderBound(body, stepsByBlock, sourceIdx)
	}
	if bound != nil {
		headerCells := bound.table.Header.Cells
		var rows []PlannedExample
		for _, row := range bound.table.Rows {
			rowObject := map[string]Value{}
			for i, header := range headerCells {
				rowObject[header] = StrValue(cellAt(row, i))
			}
			rowArgs := append(append([]Value{}, bound.step.Args...), MapValue(rowObject))
			rowStep := PlannedStep{
				Text:       bound.step.Text,
				MatchSpan:  row.Span,
				ParamSpans: bound.step.ParamSpans,
				StepDef:    bound.step.StepDef,
				Args:       rowArgs,
				Formats:    bound.step.Formats,
			}
			rowChecks := make([]RowCheck, len(headerCells))
			for i, header := range headerCells {
				rowChecks[i] = NewRowCheck(header, cellAt(row, i), cellSpanAt(row, i))
			}
			nestedScope := append(append([]string{}, ex.ScopeStack...), bound.step.Text)
			cells := strings.Join(row.Cells, " / ")
			rows = append(rows, PlannedExample{
				Name:       cells,
				Key:        cells,
				ScopeStack: nestedScope,
				Span:       row.Span,
				Steps:      []PlannedStep{rowStep},
				// Every row carries its binding paragraph's tags.
				Tags: ex.Tags,
				HeaderBinding: &HeaderBinding{
					MatchSpan:  bound.step.MatchSpan,
					ParamSpans: bound.headerSpans,
					StepDef:    bound.step.StepDef,
				},
				RowChecks: rowChecks,
			})
		}
		return candidateUnit{headerBound: true, rows: rows}
	}

	// An ```error fence anywhere marks the candidate expected-to-fail.
	var errorFence *Fence
	for i := range body {
		if f, ok := body[i].(Fence); ok && f.Info == "error" {
			fc := f
			errorFence = &fc
			break
		}
	}

	// Pass 2: table/fence immediately after a step-bearing block.
	type attachment struct {
		table *Table
		fence *Fence
		image *PlannedImage
	}
	attachments := map[int]*attachment{}
	for idx := 1; idx < len(body); idx++ {
		switch here := body[idx].(type) {
		case Table:
			if _, ok := stepsByBlock[idx-1]; ok {
				if attachments[idx-1] == nil {
					attachments[idx-1] = &attachment{}
				}
				tc := here
				attachments[idx-1].table = &tc
			}
		case Fence:
			if here.Info != "error" {
				if _, ok := stepsByBlock[idx-1]; ok {
					if attachments[idx-1] == nil {
						attachments[idx-1] = &attachment{}
					}
					fc := here
					attachments[idx-1].fence = &fc
				}
			}
		case Image:
			if _, ok := stepsByBlock[idx-1]; ok {
				if attachments[idx-1] == nil {
					attachments[idx-1] = &attachment{}
				}
				planned := PlannedImage{
					Target:    here.Target,
					MediaType: mediaTypeOf(here.Target),
					Alt:       here.Alt,
					Title:     here.Title,
					Span:      here.TargetSpan,
				}
				if isRelativeFile(here.Target) {
					planned.Path = JoinPosix(dirnamePosix(doc.Path), here.Target)
					planned.HasPath = true
				}
				if planned.MediaType != "" {
					planned.Comparator = findComparator(ctx.registry.Comparators, planned.MediaType)
				}
				attachments[idx-1].image = &planned
			}
		}
	}

	// Pass 3: rebuild the final step list, applying attachments to the last
	// step of each block.
	var finalSteps []PlannedStep
	for idx := 0; idx < len(body); idx++ {
		stepsAtIdx, ok := stepsByBlock[idx]
		if !ok {
			continue
		}
		attach := attachments[idx]
		last := len(stepsAtIdx) - 1
		for s, step := range stepsAtIdx {
			if s == last && attach != nil {
				withAttach := step
				withAttach.DataTable = attach.table
				withAttach.DocString = attach.fence
				withAttach.Image = attach.image
				finalSteps = append(finalSteps, withAttach)
				continue
			}
			finalSteps = append(finalSteps, step)
		}
	}

	var runnableSteps []PlannedStep
	if !hadAmbiguous {
		runnableSteps = finalSteps
	}

	// An `error` fence declares the candidate expected-to-fail, but here there's
	// no runnable step to produce that failure (nothing matched, or the match was
	// ambiguous). That's an author mistake, not silent Markdown — flag it.
	if errorFence != nil && len(runnableSteps) == 0 {
		*diagnostics = append(*diagnostics, errorFenceWithoutStep(errorFence.Span))
	}

	var expectedOutcome, expectedErrorMessage *string
	if errorFence != nil {
		fail := "fail"
		expectedOutcome = &fail
		trimmed := javaTrim(errorFence.Body)
		if trimmed != "" {
			msg := trimmed
			expectedErrorMessage = &msg
		}
	}

	return candidateUnit{
		matched:              len(runnableSteps) > 0,
		precededByDelimiter:  ex.PrecededByDelimiter,
		listItem:             isListItem(body),
		attached:             len(body) > 1,
		key:                  deriveExampleKey(body),
		scopeStack:           ex.ScopeStack,
		span:                 ex.Span,
		steps:                runnableSteps,
		tags:                 ex.Tags,
		expectedOutcome:      expectedOutcome,
		expectedErrorMessage: expectedErrorMessage,
	}
}

type ambiguity struct {
	matchStart int
	matchEnd   int
	candidates []hit
}

func planBlock(text string, ctx *planContext) ([]hit, []ambiguity) {
	var allSteps []hit
	var allAmbiguities []ambiguity
	for _, sen := range splitSentences(text) {
		raw := findHits(sen.text, ctx.registry, ctx.steps)
		adjusted := make([]hit, len(raw))
		for i, h := range raw {
			spans := make([]paramSpan, len(h.paramSpans))
			for j, p := range h.paramSpans {
				spans[j] = paramSpan{start: blockOffset(sen, p.start), end: blockOffset(sen, p.end)}
			}
			adjusted[i] = hit{
				expression: h.expression,
				stepDef:    h.stepDef,
				matchStart: blockOffset(sen, h.matchStart),
				matchEnd:   blockOffset(sen, h.matchEnd),
				args:       h.args,
				paramSpans: spans,
				formats:    h.formats,
			}
		}
		resolved := resolveHits(adjusted)
		if resolved.ambiguous {
			for _, c := range resolved.collisions {
				allAmbiguities = append(allAmbiguities, ambiguity{matchStart: c.matchStart, matchEnd: c.matchEnd, candidates: c.candidates})
			}
		} else if len(resolved.steps) > 0 {
			allSteps = append(allSteps, resolved.steps...)
		}
	}
	return allSteps, allAmbiguities
}

type headerBoundResult struct {
	table       Table
	step        PlannedStep
	headerSpans []Span
}

func detectHeaderBound(body []Block, stepsByBlock map[int][]PlannedStep, sourceIdx *sourceIndex) *headerBoundResult {
	for idx := 1; idx < len(body); idx++ {
		table, ok := body[idx].(Table)
		if !ok {
			continue
		}
		above := body[idx-1]
		if !isTextBearing(above) {
			continue
		}
		steps, ok := stepsByBlock[idx-1]
		if !ok || len(steps) == 0 {
			continue
		}
		aboveText := textOf(above)
		headerCells := table.Header.Cells
		offsets := make([]int, 0, len(headerCells))
		anyMissing := false
		for _, cell := range headerCells {
			o, found := wordOffset(aboveText, cell)
			if found {
				offsets = append(offsets, o)
			} else {
				anyMissing = true
				offsets = append(offsets, 0)
			}
		}
		if anyMissing {
			continue
		}
		headerSpans := make([]Span, len(headerCells))
		for i, cell := range headerCells {
			headerSpans[i] = liftSpan(sourceIdx, above, offsets[i], offsets[i]+utf16Len(cell))
		}
		return &headerBoundResult{
			table:       table,
			step:        steps[len(steps)-1],
			headerSpans: headerSpans,
		}
	}
	return nil
}

// wordOffset is the UTF-16 offset of word in haystack as a whole word
// (case-sensitive), or (0, false). Manual scan replacing lookaround regex.
func wordOffset(haystack, word string) (int, bool) {
	if word == "" {
		return 0, false
	}
	from := 0
	for {
		rel := strings.Index(haystack[from:], word)
		if rel < 0 {
			return 0, false
		}
		at := from + rel
		beforeOK := true
		if at > 0 {
			r, _ := utf8.DecodeLastRuneInString(haystack[:at])
			beforeOK = !isWordChar(r)
		}
		after := at + len(word)
		afterOK := true
		if after < len(haystack) {
			r, _ := utf8.DecodeRuneInString(haystack[after:])
			afterOK = !isWordChar(r)
		}
		if beforeOK && afterOK {
			return utf16Index(haystack, at), true
		}
		_, size := utf8.DecodeRuneInString(haystack[at:])
		if size == 0 {
			size = 1
		}
		from = at + size
	}
}

func isWordChar(r rune) bool {
	return unicode.IsLetter(r) || unicode.IsNumber(r) || r == '_'
}

// deriveExampleKey is the example's key (its identity, ADR 0017): the primary
// block's text with whitespace collapsed (a key must be one line: varar.lock
// stores one per line) and a single trailing terminator stripped.
func deriveExampleKey(body []Block) string {
	var primary Block
	for _, b := range body {
		if isTextBearing(b) {
			primary = b
			break
		}
	}
	if primary == nil {
		return ""
	}
	collapsed := whitespaceRE.ReplaceAllString(textOf(primary), " ")
	name := javaTrim(collapsed)
	if r, size := utf8.DecodeLastRuneInString(name); size > 0 {
		if r == '.' || r == '!' || r == '?' {
			name = name[:len(name)-size]
		}
	}
	return name
}

func isTextBearing(block Block) bool {
	switch block.(type) {
	case Paragraph, ListItem, Blockquote:
		return true
	}
	return false
}

func textOf(block Block) string {
	switch b := block.(type) {
	case Paragraph:
		return b.Text
	case ListItem:
		return b.Text
	case Blockquote:
		return b.Text
	}
	panic("not a text-bearing block")
}

func cellAt(row Row, i int) string {
	if i < len(row.Cells) {
		return row.Cells[i]
	}
	return ""
}

func cellSpanAt(row Row, i int) Span {
	if i < len(row.CellSpans) {
		return row.CellSpans[i]
	}
	return row.Span
}

func segmentMapOf(block Block) ([]SegmentOffset, bool) {
	switch b := block.(type) {
	case Paragraph:
		return b.SegmentMap, true
	case ListItem:
		return b.SegmentMap, true
	case Blockquote:
		return b.SegmentMap, true
	}
	return nil, false
}

func liftSpan(idx *sourceIndex, block Block, blockStart, blockEnd int) Span {
	sm, ok := segmentMapOf(block)
	if !ok {
		return blockSpanOf(block)
	}
	start := liftSegmentOffset(sm, blockStart)
	end := liftSegmentOffset(sm, blockEnd)
	return idx.spanAt(start, end)
}

// liftSegmentOffset maps a block-text offset to a source offset through the
// last segment starting at or before it (the first segment when none does).
// Segments ascend by TextOffset, so a long blockquote is searched, not walked,
// per span.
func liftSegmentOffset(segmentMap []SegmentOffset, textOffset int) int {
	k := sort.Search(len(segmentMap), func(i int) bool { return segmentMap[i].TextOffset > textOffset })
	best := segmentMap[max(k-1, 0)]
	return best.SourceOffset + (textOffset - best.TextOffset)
}

// isListItem reports whether a candidate's text block is a list item.
func isListItem(body []Block) bool {
	if len(body) == 0 {
		return false
	}
	_, ok := body[0].(ListItem)
	return ok
}
