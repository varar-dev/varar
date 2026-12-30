package core

// Projects pipeline output into the plain Value wire artifacts the conformance
// goldens pin — port of conformance.ts / conformance.rs. This file holds the
// var-doc projection; registry/plan/trace projections are added in later stages.

import "sort"

func obj(pairs ...[2]any) Value {
	m := make(map[string]Value, len(pairs))
	for _, p := range pairs {
		m[p[0].(string)] = p[1].(Value)
	}
	return Value{Kind: KindMap, Map: m}
}

func kv(k string, v Value) [2]any { return [2]any{k, v} }

func vint(n int) Value { return IntValue(int64(n)) }

// ToDocArtifact projects a parsed Doc to the var-doc wire artifact.
func ToDocArtifact(doc Doc) Value {
	examples := make([]Value, len(doc.Examples))
	for i := range doc.Examples {
		examples[i] = exampleValue(doc.Examples[i])
	}
	orphans := make([]Value, len(doc.OrphanAttachments))
	for i, o := range doc.OrphanAttachments {
		orphans[i] = tableOrFenceValue(o)
	}
	headings := make([]Value, len(doc.Headings))
	for i, h := range doc.Headings {
		headings[i] = headingValue(h)
	}
	tagComments := make([]Value, len(doc.TagComments))
	for i, c := range doc.TagComments {
		tagComments[i] = tagCommentValue(c)
	}
	return obj(
		kv("path", StrValue(doc.Path)),
		kv("examples", ListOf(examples)),
		kv("orphanAttachments", ListOf(orphans)),
		kv("headings", ListOf(headings)),
		// The tag comments and what each tags (ADR 0020). Pinned so a port
		// that parses comments but attaches tags differently goes red.
		kv("tagComments", ListOf(tagComments)),
	)
}

// tagsValue projects a tag list; nil projects as the empty list.
func tagsValue(tags []string) Value {
	out := make([]Value, len(tags))
	for i, t := range tags {
		out[i] = StrValue(t)
	}
	return ListOf(out)
}

// tagCommentValue projects a tag comment; `example` is present only when the
// comment tags an example.
func tagCommentValue(c TagComment) Value {
	m := map[string]Value{
		"tags":   tagsValue(c.Tags),
		"span":   spanValue(c.Span),
		"target": StrValue(string(c.Target)),
	}
	if c.Example != nil {
		m["example"] = vint(*c.Example)
	}
	return Value{Kind: KindMap, Map: m}
}

func spanValue(s Span) Value {
	return obj(
		kv("startOffset", vint(s.StartOffset)),
		kv("endOffset", vint(s.EndOffset)),
		kv("startLine", vint(s.StartLine)),
		kv("startCol", vint(s.StartCol)),
		kv("endLine", vint(s.EndLine)),
		kv("endCol", vint(s.EndCol)),
	)
}

func segmentOffsetValue(o SegmentOffset) Value {
	return obj(
		kv("textOffset", vint(o.TextOffset)),
		kv("sourceOffset", vint(o.SourceOffset)),
	)
}

func segmentMapValue(m []SegmentOffset) Value {
	out := make([]Value, len(m))
	for i, o := range m {
		out[i] = segmentOffsetValue(o)
	}
	return ListOf(out)
}

func rowValue(r Row) Value {
	cells := make([]Value, len(r.Cells))
	for i, c := range r.Cells {
		cells[i] = StrValue(c)
	}
	spans := make([]Value, len(r.CellSpans))
	for i, s := range r.CellSpans {
		spans[i] = spanValue(s)
	}
	return obj(
		kv("cells", ListOf(cells)),
		kv("cellSpans", ListOf(spans)),
		kv("span", spanValue(r.Span)),
	)
}

func tableValue(t Table) Value {
	rows := make([]Value, len(t.Rows))
	for i := range t.Rows {
		rows[i] = rowValue(t.Rows[i])
	}
	return obj(
		kv("kind", StrValue("table")),
		kv("span", spanValue(t.Span)),
		kv("header", rowValue(t.Header)),
		kv("rows", ListOf(rows)),
	)
}

func fenceValue(f Fence) Value {
	return obj(
		kv("kind", StrValue("fence")),
		kv("span", spanValue(f.Span)),
		kv("info", StrValue(f.Info)),
		kv("body", StrValue(f.Body)),
		kv("bodySpan", spanValue(f.BodySpan)),
	)
}

func headingValue(h Heading) Value {
	return obj(
		kv("kind", StrValue("heading")),
		kv("level", vint(h.Level)),
		kv("text", StrValue(h.Text)),
		kv("span", spanValue(h.Span)),
	)
}

func paragraphValue(p Paragraph) Value {
	return obj(
		kv("kind", StrValue("paragraph")),
		kv("text", StrValue(p.Text)),
		kv("span", spanValue(p.Span)),
		kv("segmentMap", segmentMapValue(p.SegmentMap)),
	)
}

func listItemValue(l ListItem) Value {
	return obj(
		kv("kind", StrValue("list_item")),
		kv("text", StrValue(l.Text)),
		kv("span", spanValue(l.Span)),
		kv("segmentMap", segmentMapValue(l.SegmentMap)),
		kv("ordered", BoolValue(l.Ordered)),
		kv("markerSpan", spanValue(l.MarkerSpan)),
	)
}

func blockquoteValue(b Blockquote) Value {
	return obj(
		kv("kind", StrValue("blockquote")),
		kv("text", StrValue(b.Text)),
		kv("span", spanValue(b.Span)),
		kv("segmentMap", segmentMapValue(b.SegmentMap)),
	)
}

func thematicBreakValue(t ThematicBreak) Value {
	return obj(
		kv("kind", StrValue("thematic_break")),
		kv("span", spanValue(t.Span)),
	)
}

func blockValue(b Block) Value {
	switch v := b.(type) {
	case Heading:
		return headingValue(v)
	case Paragraph:
		return paragraphValue(v)
	case ListItem:
		return listItemValue(v)
	case Blockquote:
		return blockquoteValue(v)
	case Table:
		return tableValue(v)
	case Fence:
		return fenceValue(v)
	case Image:
		return imageValue(v)
	case ThematicBreak:
		return thematicBreakValue(v)
	case Comment:
		return obj(
			kv("kind", StrValue("comment")),
			kv("text", StrValue(v.Text)),
			kv("span", spanValue(v.Span)),
		)
	}
	panic("unknown block type")
}

func tableOrFenceValue(b Block) Value {
	switch v := b.(type) {
	case Table:
		return tableValue(v)
	case Fence:
		return fenceValue(v)
	case Image:
		return imageValue(v)
	}
	panic("orphan attachment must be table, fence or image")
}

func imageValue(image Image) Value {
	m := obj(
		kv("kind", StrValue("image")),
		kv("span", spanValue(image.Span)),
		kv("alt", StrValue(image.Alt)),
		kv("target", StrValue(image.Target)),
		kv("targetSpan", spanValue(image.TargetSpan)),
	)
	if image.Title != nil {
		m.Map["title"] = StrValue(*image.Title)
	}
	return m
}

// plannedImageValue is the planned image without its comparator, which is a
// function.
func plannedImageValue(image PlannedImage) Value {
	m := obj(
		kv("target", StrValue(image.Target)),
		kv("alt", StrValue(image.Alt)),
		kv("span", spanValue(image.Span)),
	)
	if image.HasPath {
		m.Map["path"] = StrValue(image.Path)
	}
	if image.MediaType != "" {
		m.Map["mediaType"] = StrValue(image.MediaType)
	}
	if image.Title != nil {
		m.Map["title"] = StrValue(*image.Title)
	}
	return m
}

// BundleArtifacts are all four projected wire artifacts for one bundle.
type BundleArtifacts struct {
	Doc      Value
	Registry Value
	Plan     Value
	Trace    Value
}

// ToFailureArtifact projects a caught step failure to the FailureArtifact wire
// shape. A nil failure falls through to "thrown".
func ToFailureArtifact(failure *StepFailure, matchSpan Span) Value {
	line := matchSpan.StartLine
	anchorSpan := matchSpan
	if failure != nil {
		anchorSpan = anchor(failure.Error, matchSpan)
	}
	anchorVal := spanValue(anchorSpan)

	if failure == nil {
		return kindLineAnchor("thrown", line, anchorVal)
	}
	switch failure.Error.Kind {
	case SECellMismatch:
		var failing []Value
		for _, c := range failure.Error.Cells {
			failing = append(failing, failureCell(c))
		}
		return obj(
			kv("kind", StrValue("cell-mismatch")),
			kv("line", vint(line)),
			kv("anchor", anchorVal),
			kv("message", StrValue(failure.Error.Message())),
			kv("cells", ListOf(failing)),
		)
	case SEReturnShape:
		return kindLineAnchorMsg("return-shape", line, anchorVal, failure.Error.Message())
	case SEComparator:
		return kindLineAnchorMsg("comparator", line, anchorVal, failure.Error.Message())
	case SEUnexpectedPass:
		return kindLineAnchorMsg("unexpected-pass", line, anchorVal, failure.Error.Message())
	default:
		return kindLineAnchor("thrown", line, anchorVal)
	}
}

func failureCell(c CellMismatch) Value {
	m := obj(
		kv("label", StrValue(c.Label)),
		kv("expected", StrValue(c.Expected.Text)),
		kv("actual", StrValue(c.Actual.Text)),
		kv("span", spanValue(c.Span)),
	)
	// As in the run result (ADR 0023): the media type when the actual side is
	// a file, and how the two sides differ.
	wire := cellFailure(c)
	if wire.Replacement != nil {
		m.Map["replacement"] = StrValue(*wire.Replacement)
	}
	if wire.MediaType != "" {
		m.Map["mediaType"] = StrValue(wire.MediaType)
	}
	if wire.Difference != nil {
		difference := obj(kv("summary", StrValue(wire.Difference.Summary)))
		if wire.Difference.Path != "" {
			difference.Map["path"] = StrValue(wire.Difference.Path)
			difference.Map["mediaType"] = StrValue(wire.Difference.MediaType)
		}
		m.Map["difference"] = difference
	}
	return m
}

func kindLineAnchor(kind string, line int, anchorVal Value) Value {
	return obj(
		kv("kind", StrValue(kind)),
		kv("line", vint(line)),
		kv("anchor", anchorVal),
	)
}

// kindLineAnchorMsg is kindLineAnchor plus the core-generated message. `thrown`
// uses the message-less form: those messages come from handlers and language
// runtimes, which differ legitimately between ports.
func kindLineAnchorMsg(kind string, line int, anchorVal Value, message string) Value {
	return obj(
		kv("kind", StrValue(kind)),
		kv("line", vint(line)),
		kv("anchor", anchorVal),
		kv("message", StrValue(message)),
	)
}

// fileStem recovers the cross-language-shared step-file stem (strip the last
// extension), e.g. numerals.steps.go → numerals.steps.
func fileStem(path string) string {
	base := path
	for i := len(path) - 1; i >= 0; i-- {
		if path[i] == '/' || path[i] == '\\' {
			base = path[i+1:]
			break
		}
	}
	dot := -1
	for i := len(base) - 1; i >= 0; i-- {
		if base[i] == '.' {
			dot = i
			break
		}
	}
	if dot > 0 {
		return base[:dot]
	}
	return base
}

// RunConformance runs one bundle end-to-end: plan, execute (recording
// observations), and project all four wire artifacts. Port of runConformance.
// RunConformance runs every example and projects the four bundle artifacts.
// workspace carries the other oaths in the bundle, for one that exercises
// reference blocks (ADR 0016); a single-document bundle passes EmptyWorkspace().
func RunConformance(doc Doc, registry Registry, stateFactory func() any, workspace OathWorkspace) BundleArtifacts {
	return RunConformancePerStepFile(doc, registry, func(string) any { return stateFactory() }, workspace)
}

// RunConformancePerStepFile is RunConformance for a bundle with several step
// files, each owning its own state: createContext receives the source file of
// the step file whose fresh state is wanted (a registration's
// ExpressionSourceFile), exactly as ExecutePorts.CreateContext does.
func RunConformancePerStepFile(doc Doc, registry Registry, createContext func(stepFile string) any, workspace OathWorkspace) BundleArtifacts {
	return runConformance(doc, registry, ExecutePorts{CreateContext: createContext}, workspace, nil)
}

// RunConformanceWithStates is RunConformance for step files whose states are
// also released (ADR 0021): states begins each example's run, exactly as
// ExecutePorts.States does.
func RunConformanceWithStates(doc Doc, registry Registry, states func() ExampleStates, workspace OathWorkspace) BundleArtifacts {
	return runConformance(doc, registry, ExecutePorts{States: states}, workspace, nil)
}

// RunConformanceWithLevels is the general form the others narrow: contexts
// supplies CreateContext or States, and levels is the bundle's
// `diagnostics.json`, when it has one — the level of each configurable
// diagnostic, as varar.config.json's `diagnostics` gives it (nil for none).
func RunConformanceWithLevels(doc Doc, registry Registry, contexts ExecutePorts, workspace OathWorkspace, levels DiagnosticLevels) BundleArtifacts {
	return runConformance(doc, registry, contexts, workspace, levels)
}

func runConformance(doc Doc, registry Registry, contexts ExecutePorts, workspace OathWorkspace, levels DiagnosticLevels) BundleArtifacts {
	execution := PlanWithLevels(doc, registry, workspace, levels)

	observed := map[int][]StepObservation{}
	ports := ExecutePorts{
		Reporter:      func(Diagnostic) {},
		CreateContext: contexts.CreateContext,
		States:        contexts.States,
		Observer: func(o StepObservation) {
			observed[o.ExampleIndex] = append(observed[o.ExampleIndex], o)
		},
	}

	queue := CollectExamples(execution, ports)
	traceExamples := make([]Value, 0, len(queue))
	for k, queued := range queue {
		outcome := "pass"
		var released []error
		if failure := queued.Run(); failure != nil {
			outcome = "fail"
			released = failure.ReleaseErrors
		}

		planned := execution.Examples[k]
		obs := observed[k]

		steps := make([]Value, 0, len(planned.Steps))
		for i := range planned.Steps {
			step := planned.Steps[i]
			ordinal := i + 1
			// Prefer the first "fail" observation for this ordinal; else the last.
			var chosen *StepObservation
			for j := range obs {
				if obs[j].Ordinal != ordinal {
					continue
				}
				chosen = &obs[j]
				if obs[j].Outcome == OutcomeFail {
					break
				}
			}
			stepOutcome := "skipped"
			if chosen != nil {
				stepOutcome = chosen.Outcome.String()
			}

			contextKey := obj(
				kv("exampleName", StrValue(queued.Name)),
				kv("stepFile", StrValue(fileStem(step.StepDef.ExpressionSourceFile))),
			)
			m := map[string]Value{
				"exampleName":       StrValue(queued.Name),
				"ordinal":           vint(ordinal),
				"stepText":          StrValue(step.Text),
				"matchedExpression": StrValue(step.StepDef.Expression),
				"contextKey":        contextKey,
				"outcome":           StrValue(stepOutcome),
			}
			if stepOutcome == "fail" {
				var failure *StepFailure
				if chosen != nil {
					failure = chosen.Error
				}
				m["failure"] = ToFailureArtifact(failure, step.MatchSpan)
			}
			steps = append(steps, Value{Kind: KindMap, Map: m})
		}

		example := map[string]Value{
			"name":    StrValue(queued.Name),
			"outcome": StrValue(outcome),
			"steps":   ListOf(steps),
		}
		// Errors raised while releasing the example's state (ADR 0021), absent
		// when there were none. A release error has no step, so its line is the
		// example's first line in this oath; unlike a step's `thrown`, its
		// message IS pinned — it is how the trace tells which release failed.
		if len(released) > 0 {
			firstLine := 0
			for _, step := range planned.Steps {
				if step.DocPath == "" {
					firstLine = step.MatchSpan.StartLine
					break
				}
			}
			if firstLine == 0 && len(planned.Steps) > 0 {
				firstLine = planned.Steps[0].MatchSpan.StartLine
			}
			failures := make([]Value, len(released))
			for i, err := range released {
				failures[i] = obj(
					kv("kind", StrValue("thrown")),
					kv("line", vint(firstLine)),
					kv("message", StrValue(err.Error())),
				)
			}
			example["releaseFailures"] = ListOf(failures)
		}
		traceExamples = append(traceExamples, Value{Kind: KindMap, Map: example})
	}

	trace := obj(kv("examples", ListOf(traceExamples)))

	return BundleArtifacts{
		Doc:      ToDocArtifact(doc),
		Registry: ToRegistryArtifact(registry),
		Plan:     ToPlanArtifact(execution),
		Trace:    trace,
	}
}

// ToRegistryArtifact projects a Registry to the registry wire artifact.
func ToRegistryArtifact(registry Registry) Value {
	steps := make([]Value, len(registry.Steps))
	for i, s := range registry.Steps {
		names := ParameterTypeNames(s.Expression)
		nameVals := make([]Value, len(names))
		for j, n := range names {
			nameVals[j] = StrValue(n)
		}
		steps[i] = obj(
			kv("expression", StrValue(s.Expression)),
			kv("parameterTypeNames", ListOf(nameVals)),
		)
	}
	pts := make([]Value, len(registry.CustomParameterTypes))
	for i, p := range registry.CustomParameterTypes {
		pts[i] = obj(
			kv("name", StrValue(p.Name)),
			kv("regexp", StrValue(p.Regexp)),
		)
	}
	artifact := obj(
		kv("steps", ListOf(steps)),
		kv("parameterTypes", ListOf(pts)),
	)
	// The media types a comparator is registered for (ADR 0023), sorted.
	// Absent when the bundle registers none.
	if len(registry.Comparators) > 0 {
		mediaTypes := make([]string, len(registry.Comparators))
		for i, c := range registry.Comparators {
			mediaTypes[i] = c.MediaType
		}
		sort.Strings(mediaTypes)
		values := make([]Value, len(mediaTypes))
		for i, mediaType := range mediaTypes {
			values[i] = StrValue(mediaType)
		}
		artifact.Map["comparators"] = ListOf(values)
	}
	return artifact
}

// ToPlanArtifact projects an ExecutionPlan to the plan wire artifact.
func ToPlanArtifact(plan ExecutionPlan) Value {
	source := plan.Doc.Source
	examples := make([]Value, len(plan.Examples))
	for i := range plan.Examples {
		examples[i] = plannedExampleValue(source, plan.Examples[i])
	}
	diags := make([]Value, len(plan.Diagnostics))
	for i, d := range plan.Diagnostics {
		diags[i] = diagnosticValue(d)
	}
	return obj(
		kv("examples", ListOf(examples)),
		kv("diagnostics", ListOf(diags)),
	)
}

func plannedExampleValue(source string, ex PlannedExample) Value {
	scope := make([]Value, len(ex.ScopeStack))
	for i, s := range ex.ScopeStack {
		scope[i] = StrValue(s)
	}
	outcome := "pass"
	if ex.ExpectedOutcome != nil {
		outcome = *ex.ExpectedOutcome
	}
	m := map[string]Value{
		"name":            StrValue(ex.Name),
		"key":             StrValue(ex.Key),
		"scopeStack":      ListOf(scope),
		"span":            spanValue(ex.Span),
		"tags":            tagsValue(ex.Tags),
		"expectedOutcome": StrValue(outcome),
	}
	if ex.ExpectedErrorMessage != nil {
		m["expectedErrorMessage"] = StrValue(*ex.ExpectedErrorMessage)
	}
	steps := make([]Value, len(ex.Steps))
	for i := range ex.Steps {
		steps[i] = plannedStepValue(source, ex.Steps[i])
	}
	m["steps"] = ListOf(steps)
	return Value{Kind: KindMap, Map: m}
}

func plannedStepValue(source string, step PlannedStep) Value {
	paramNames := ParameterTypeNames(step.StepDef.Expression)
	args := make([]Value, len(step.ParamTexts))
	for i, text := range step.ParamTexts {
		var paramType Value
		if i < len(paramNames) {
			paramType = StrValue(paramNames[i])
		} else {
			paramType = NullValue
		}
		args[i] = obj(
			kv("value", StrValue(text)),
			kv("parameterType", paramType),
		)
	}
	spans := make([]Value, len(step.ParamSpans))
	for i, s := range step.ParamSpans {
		spans[i] = spanValue(s)
	}
	m := map[string]Value{
		"text":              StrValue(step.Text),
		"matchSpan":         spanValue(step.MatchSpan),
		"paramSpans":        ListOf(spans),
		"matchedExpression": StrValue(step.StepDef.Expression),
		"args":              ListOf(args),
	}
	// Present only on a step a reference block spliced in from another oath
	// (ADR 0016): the document its spans belong to.
	if step.DocPath != "" {
		m["docPath"] = StrValue(step.DocPath)
	}
	if step.DataTable != nil {
		m["dataTable"] = tableValue(*step.DataTable)
	}
	if step.DocString != nil {
		m["docString"] = docStringValue(*step.DocString)
	}
	if step.Image != nil {
		m["image"] = plannedImageValue(*step.Image)
	}
	return Value{Kind: KindMap, Map: m}
}

func docStringValue(f Fence) Value {
	return obj(
		kv("content", StrValue(f.Body)),
		kv("contentType", StrValue(f.Info)),
		kv("span", spanValue(f.BodySpan)),
	)
}

func diagnosticValue(d Diagnostic) Value {
	return obj(
		kv("code", StrValue(diagnosticCodeString(d.Code))),
		kv("severity", StrValue(severityString(d.Severity))),
		kv("span", spanValue(d.Span)),
	)
}

func diagnosticCodeString(code DiagnosticCode) string {
	switch code {
	case CodeAmbiguousMatch:
		return "ambiguous-match"
	case CodeErrorFenceWithoutStep:
		return "error-fence-without-step"
	case CodeDrift:
		return "drift"
	case CodeReferenceNotFound:
		return "reference-not-found"
	case CodeReferenceEmpty:
		return "reference-empty"
	case CodeReferenceCycle:
		return "reference-cycle"
	case CodeAmbiguousAnchor:
		return "ambiguous-anchor"
	case CodeTagAttachesToNothing:
		return "tag-attaches-to-nothing"
	case CodeTagMergesIntoExample:
		return "tag-merges-into-example"
	case CodeOathWithoutExamples:
		return "oath-without-examples"
	case CodeExampleWithoutSensor:
		return "example-without-sensor"
	}
	return ""
}

func severityString(s Severity) string {
	switch s {
	case SeverityError:
		return "error"
	case SeverityWarning:
		return "warning"
	case SeverityInfo:
		return "info"
	}
	return ""
}

func exampleValue(e Example) Value {
	scope := make([]Value, len(e.ScopeStack))
	for i, s := range e.ScopeStack {
		scope[i] = StrValue(s)
	}
	body := make([]Value, len(e.Body))
	for i, blk := range e.Body {
		body[i] = blockValue(blk)
	}
	return obj(
		kv("scopeStack", ListOf(scope)),
		kv("span", spanValue(e.Span)),
		kv("body", ListOf(body)),
		kv("precededByDelimiter", BoolValue(e.PrecededByDelimiter)),
		kv("tags", tagsValue(e.Tags)),
	)
}
