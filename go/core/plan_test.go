package core

import (
	"reflect"
	"testing"
)

// Port of the plan.test.ts / e2e.test.ts example-boundary tests (ADR 0012,
// ADR 0022).

// bankReg registers the three banking stimuli used by the delimiter tests.
func bankReg(t *testing.T) Registry {
	t.Helper()
	r := CreateRegistry()
	for _, expr := range []string{
		"I have {int} in my account",
		"I withdraw {int}",
		"I should have {int} left",
	} {
		next, err := AddStep(r, expr, "steps.ts", 1, NoopHandler(), stimulusKind())
		if err != nil {
			t.Fatalf("add step %q: %v", expr, err)
		}
		r = next
	}
	return r
}

// noSensorCheck is for a test about something else, whose example has no sensor.
var noSensorCheck = DiagnosticLevels{"example-without-sensor": LevelOff}

func stepTexts(ex PlannedExample) []string {
	out := make([]string, len(ex.Steps))
	for i, s := range ex.Steps {
		out[i] = s.Text
	}
	return out
}

// allStepTexts is the step texts of every planned example, in order.
func allStepTexts(result ExecutionPlan) [][]string {
	out := make([][]string, len(result.Examples))
	for i, ex := range result.Examples {
		out[i] = stepTexts(ex)
	}
	return out
}

func TestConsecutiveMatchingParagraphsAreAnExampleEach(t *testing.T) {
	source := "I have 100 in my account.\n\nI withdraw 40.\n\nI should have 60 left."
	result := Plan(Parse("m.md", source), bankReg(t), EmptyWorkspace())
	want := [][]string{{"I have 100 in my account"}, {"I withdraw 40"}, {"I should have 60 left"}}
	if got := allStepTexts(result); !reflect.DeepEqual(got, want) {
		t.Fatalf("steps got %v, want %v", got, want)
	}
	names := []string{}
	for _, ex := range result.Examples {
		names = append(names, ex.Name)
	}
	wantNames := []string{"I have 100 in my account", "I withdraw 40", "I should have 60 left"}
	if !reflect.DeepEqual(names, wantNames) {
		t.Errorf("names got %v, want %v", names, wantNames)
	}
}

func TestTheItemsOfAListAreTheStepsOfOneExample(t *testing.T) {
	source := "- I have 100 in my account.\n- I withdraw 40.\n- I should have 60 left."
	result := Plan(Parse("m.md", source), bankReg(t), EmptyWorkspace())
	if len(result.Examples) != 1 {
		t.Fatalf("expected 1 example, got %d", len(result.Examples))
	}
	got := stepTexts(result.Examples[0])
	want := []string{"I have 100 in my account", "I withdraw 40", "I should have 60 left"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("steps got %v, want %v", got, want)
	}
	// The name is the first matching item's text.
	if result.Examples[0].Name != "I have 100 in my account" {
		t.Errorf("name got %q", result.Examples[0].Name)
	}
}

func TestAListAfterAParagraphStartsANewExampleAndSoDoesAParagraphAfterAList(t *testing.T) {
	source := "I have 100 in my account.\n\n- I withdraw 40.\n- I should have 60 left.\n\nI withdraw 40."
	result := Plan(Parse("m.md", source), bankReg(t), EmptyWorkspace())
	want := [][]string{
		{"I have 100 in my account"},
		{"I withdraw 40", "I should have 60 left"},
		{"I withdraw 40"},
	}
	if got := allStepTexts(result); !reflect.DeepEqual(got, want) {
		t.Errorf("steps got %v, want %v", got, want)
	}
}

func TestAMatchingParagraphAfterATableOrADocStringContinuesTheExample(t *testing.T) {
	table := "I have 100 in my account.\n\n| a |\n| - |\n| 1 |\n\nI withdraw 40."
	fence := "I have 100 in my account.\n\n```\ntext\n```\n\nI withdraw 40."
	want := [][]string{{"I have 100 in my account", "I withdraw 40"}}
	for _, source := range []string{table, fence} {
		result := Plan(Parse("m.md", source), bankReg(t), EmptyWorkspace())
		if got := allStepTexts(result); !reflect.DeepEqual(got, want) {
			t.Errorf("%q: steps got %v, want %v", source, got, want)
		}
	}
}

func TestOnlyTheParagraphStraightAfterATableContinuesTheExample(t *testing.T) {
	source := "I have 100 in my account.\n\n| a |\n| - |\n| 1 |\n\nI withdraw 40.\n\nI should have 60 left."
	result := Plan(Parse("m.md", source), bankReg(t), EmptyWorkspace())
	want := [][]string{
		{"I have 100 in my account", "I withdraw 40"},
		{"I should have 60 left"},
	}
	if got := allStepTexts(result); !reflect.DeepEqual(got, want) {
		t.Errorf("steps got %v, want %v", got, want)
	}
}

func TestThematicBreakSplitsMatchingParagraphs(t *testing.T) {
	source := "I have 100 in my account.\n\n---\n\nI withdraw 40."
	result := Plan(Parse("h.md", source), bankReg(t), EmptyWorkspace())
	if len(result.Examples) != 2 {
		t.Fatalf("expected 2 examples, got %d", len(result.Examples))
	}
	if !reflect.DeepEqual(stepTexts(result.Examples[0]), []string{"I have 100 in my account"}) ||
		!reflect.DeepEqual(stepTexts(result.Examples[1]), []string{"I withdraw 40"}) {
		t.Errorf("unexpected split: %v / %v", stepTexts(result.Examples[0]), stepTexts(result.Examples[1]))
	}
}

func TestHeadingSplitsMatchingParagraphs(t *testing.T) {
	source := "I have 100 in my account.\n\n## Next\n\nI withdraw 40."
	result := Plan(Parse("hd.md", source), bankReg(t), EmptyWorkspace())
	if len(result.Examples) != 2 {
		t.Fatalf("expected 2 examples, got %d", len(result.Examples))
	}
	if !reflect.DeepEqual(result.Examples[1].ScopeStack, []string{"Next"}) {
		t.Errorf("scope got %v", result.Examples[1].ScopeStack)
	}
}

func TestProseBetweenMatchingParagraphsSplitsTheExample(t *testing.T) {
	source := "I have 100 in my account.\n\nJust explaining what happens next.\n\nI withdraw 40."
	result := Plan(Parse("p.md", source), bankReg(t), EmptyWorkspace())
	if len(result.Examples) != 2 {
		t.Fatalf("expected 2 examples, got %d", len(result.Examples))
	}
	if !reflect.DeepEqual(stepTexts(result.Examples[0]), []string{"I have 100 in my account"}) ||
		!reflect.DeepEqual(stepTexts(result.Examples[1]), []string{"I withdraw 40"}) {
		t.Errorf("unexpected split: %v / %v", stepTexts(result.Examples[0]), stepTexts(result.Examples[1]))
	}
}

func TestLeadingAndTrailingProseDoesNotMerge(t *testing.T) {
	source := "A preamble that matches nothing.\n\nI withdraw 40.\n\nA closing remark."
	result := Plan(Parse("pp.md", source), bankReg(t), EmptyWorkspace())
	if len(result.Examples) != 1 {
		t.Fatalf("expected 1 example, got %d", len(result.Examples))
	}
	if !reflect.DeepEqual(stepTexts(result.Examples[0]), []string{"I withdraw 40"}) {
		t.Errorf("steps got %v", stepTexts(result.Examples[0]))
	}
}

func TestConsecutiveListItemsMergeIntoOneExample(t *testing.T) {
	r := CreateRegistry()
	for _, expr := range []string{"I have {int} in my account", "I withdraw {int}"} {
		next, err := AddStep(r, expr, "steps.ts", 1, NoopHandler(), stimulusKind())
		if err != nil {
			t.Fatalf("add step %q: %v", expr, err)
		}
		r = next
	}
	// Two items of one list → one example, shared state.
	source := "# Bullets\n\n- Given I have 100 in my account\n- When I withdraw 40"
	result := Plan(Parse("b.md", source), r, EmptyWorkspace())
	if len(result.Examples) != 1 {
		t.Fatalf("expected 1 example, got %d", len(result.Examples))
	}
	want := []string{"I have 100 in my account", "I withdraw 40"}
	if !reflect.DeepEqual(stepTexts(result.Examples[0]), want) {
		t.Errorf("steps got %v, want %v", stepTexts(result.Examples[0]), want)
	}
}

func TestAmbiguousMatchProducesNoRunnableExample(t *testing.T) {
	r := CreateRegistry()
	r1, err := AddStep(r, "I have {int} cukes", "steps.ts", 1, NoopHandler(), stimulusKind())
	if err != nil {
		t.Fatal(err)
	}
	r2, err := AddStep(r1, "I have {word} cukes", "steps.ts", 2, NoopHandler(), stimulusKind())
	if err != nil {
		t.Fatal(err)
	}
	result := Plan(Parse("a.md", "I have 42 cukes."), r2, EmptyWorkspace())
	if len(result.Diagnostics) != 1 {
		t.Fatalf("expected 1 diagnostic, got %d", len(result.Diagnostics))
	}
	if result.Diagnostics[0].Code != CodeAmbiguousMatch {
		t.Errorf("diagnostic code %v", result.Diagnostics[0].Code)
	}
	// An ambiguous candidate has no runnable step, so it is prose (a delimiter),
	// not an example — the diagnostic is the signal. See ADR 0012.
	if len(result.Examples) != 0 {
		t.Errorf("expected 0 examples, got %d", len(result.Examples))
	}
}

func TestMultiTableShapeSurvivesBlankLines(t *testing.T) {
	r := CreateRegistry()
	for i, expr := range []string{
		"the following users have been imported",
		"the following assets have been imported",
	} {
		next, err := AddStep(r, expr, "s.ts", i+1, NoopHandler(), stimulusKind())
		if err != nil {
			t.Fatalf("add step %q: %v", expr, err)
		}
		r = next
	}
	source := "Given the following users have been imported:\n\n" +
		"| email | name |\n| ----- | ---- |\n| a@b.c | Ada  |\n\n" +
		"And the following assets have been imported:\n\n" +
		"| name  |\n| ----- |\n| Moose |"
	result := Plan(Parse("basket.md", source), r, EmptyWorkspace())
	if len(result.Examples) != 1 {
		t.Fatalf("expected 1 example, got %d", len(result.Examples))
	}
	ex := result.Examples[0]
	if len(ex.Steps) != 2 {
		t.Fatalf("expected 2 steps, got %d", len(ex.Steps))
	}
	if ex.Steps[0].DataTable == nil || len(ex.Steps[0].DataTable.Rows) != 1 {
		t.Errorf("step 0 table rows unexpected")
	}
	if ex.Steps[1].DataTable == nil || len(ex.Steps[1].DataTable.Rows) != 1 {
		t.Errorf("step 1 table rows unexpected")
	}
}

// An example a reference block opens belongs to the referring document (ADR
// 0016): its span is the reference block in THIS source (extended by any later
// paragraph of its own), and it sits under this document's headings — never
// the referenced section's.
func TestReferenceOpenedExampleBelongsToReferringDocument(t *testing.T) {
	shared := Parse("shared.md", "# Setup\n\n## Funded\n\nI have 100 in my account.\n\nI withdraw 40.")
	refBlock := "[Funded](./shared.md#funded)"
	main := Parse("main.md", "# Late fees\n\n## Balance\n\nSome prose.\n\n"+refBlock+"\n\nI should have 60 left.")
	ws := BuildWorkspace([]Doc{shared, main})
	result := PlanWithLevels(main, bankReg(t), ws, noSensorCheck)
	if len(result.Diagnostics) != 0 {
		t.Fatalf("unexpected diagnostics: %+v", result.Diagnostics)
	}
	if len(result.Examples) != 1 {
		t.Fatalf("expected 1 example, got %d", len(result.Examples))
	}
	ex := result.Examples[0]
	wantSteps := []string{"I have 100 in my account", "I withdraw 40", "I should have 60 left"}
	if got := stepTexts(ex); !reflect.DeepEqual(got, wantSteps) {
		t.Errorf("steps got %v, want %v", got, wantSteps)
	}
	if ex.Key != "I should have 60 left" {
		t.Errorf("key got %q, want the example's own first matching paragraph", ex.Key)
	}
	if ex.Name != "Balance" {
		t.Errorf("name got %q, want its only heading", ex.Name)
	}
	if want := []string{"Late fees", "Balance"}; !reflect.DeepEqual(ex.ScopeStack, want) {
		t.Errorf("scopeStack got %v, want %v (the referring document's)", ex.ScopeStack, want)
	}
	got := main.Source[ex.Span.StartOffset:ex.Span.EndOffset]
	if want := refBlock + "\n\nI should have 60 left."; got != want {
		t.Errorf("span slices %q, want %q", got, want)
	}
	for _, s := range ex.Steps[:2] {
		if s.DocPath != "shared.md" {
			t.Errorf("spliced step %q docPath got %q, want shared.md", s.Text, s.DocPath)
		}
	}
}

func TestReferenceOnlyExampleSpansTheReferenceBlock(t *testing.T) {
	shared := Parse("shared.md", "# Funded\n\nI have 100 in my account.")
	refBlock := "[Funded](./shared.md#funded)"
	main := Parse("main.md", "# Late fees\n\nSome prose.\n\n"+refBlock+"\n\nMore prose.")
	result := Plan(main, bankReg(t), BuildWorkspace([]Doc{shared, main}))
	if len(result.Examples) != 1 {
		t.Fatalf("expected 1 example, got %d", len(result.Examples))
	}
	ex := result.Examples[0]
	if got := main.Source[ex.Span.StartOffset:ex.Span.EndOffset]; got != refBlock {
		t.Errorf("span slices %q, want %q", got, refBlock)
	}
	if want := []string{"Late fees"}; !reflect.DeepEqual(ex.ScopeStack, want) {
		t.Errorf("scopeStack got %v, want %v", ex.ScopeStack, want)
	}
	if ex.Key != "I have 100 in my account" {
		t.Errorf("key got %q", ex.Key)
	}
	if ex.Name != "Late fees" {
		t.Errorf("name got %q", ex.Name)
	}
}

// #220: an oath that plans no example is reported once, at its first heading.
func TestAnOathThatPlansNoExampleIsReportedOnceAtItsFirstHeading(t *testing.T) {
	doc := Parse("p.md", "Opening prose.\n\n# Prose\n\nI have 5 cukes in my belly.")
	diagnostics := Plan(doc, CreateRegistry(), EmptyWorkspace()).Diagnostics
	if len(diagnostics) != 1 {
		t.Fatalf("expected 1 diagnostic, got %+v", diagnostics)
	}
	d := diagnostics[0]
	if d.Code != CodeOathWithoutExamples || d.Severity != SeverityError {
		t.Errorf("got code %v severity %v", d.Code, d.Severity)
	}
	if d.Span.StartLine != 3 || d.Span.StartCol != 1 || d.Span.EndLine != 3 {
		t.Errorf("span got %+v", d.Span)
	}
}

func TestAnOathWithNoHeadingIsReportedAtItsFirstParagraphAnEmptyOneAtItsStart(t *testing.T) {
	type at struct {
		code      DiagnosticCode
		startLine int
		endOffset int
	}
	where := func(source string) []at {
		out := []at{}
		for _, d := range Plan(Parse("p.md", source), CreateRegistry(), EmptyWorkspace()).Diagnostics {
			out = append(out, at{d.Code, d.Span.StartLine, d.Span.EndOffset})
		}
		return out
	}
	if got, want := where("\nJust prose."), []at{{CodeOathWithoutExamples, 2, 12}}; !reflect.DeepEqual(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
	if got, want := where(""), []at{{CodeOathWithoutExamples, 1, 0}}; !reflect.DeepEqual(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
}

// #220: an example in which every step is a stimulus checks nothing but that
// its steps don't throw.
func sensorBank(t *testing.T) Registry {
	t.Helper()
	r := CreateRegistry()
	for _, step := range []struct {
		expression string
		kind       *StepKind
	}{
		{"{word} deposits {int}", stimulusKind()},
		{"{word} withdraws {int}", stimulusKind()},
		{"{word}'s balance is {int}", sensorKind()},
		{"{word} closes the account", nil},
		{"debtor owes creditor", sensorKind()},
		{"debtor pays creditor", stimulusKind()},
	} {
		next, err := AddStep(r, step.expression, "bank.steps.go", 1, NoopHandler(), step.kind)
		if err != nil {
			t.Fatalf("add step %q: %v", step.expression, err)
		}
		r = next
	}
	return r
}

func withoutSensor(t *testing.T, source string, levels DiagnosticLevels) []Diagnostic {
	t.Helper()
	out := []Diagnostic{}
	for _, d := range PlanWithLevels(Parse("bank.md", source), sensorBank(t), EmptyWorkspace(), levels).Diagnostics {
		if d.Code == CodeExampleWithoutSensor {
			out = append(out, d)
		}
	}
	return out
}

func TestAnExampleInWhichEveryStepIsAStimulusIsAWarningOverTheWholeExample(t *testing.T) {
	found := withoutSensor(t, "# Bank\n\nAlice deposits 100.\nAlice withdraws 30.\n", nil)
	if len(found) != 1 {
		t.Fatalf("expected 1 diagnostic, got %+v", found)
	}
	d := found[0]
	if d.Severity != SeverityWarning || d.Code.String() != "example-without-sensor" {
		t.Errorf("got code %v severity %v", d.Code, d.Severity)
	}
	want := "This example has no sensor, so it checks nothing but that its steps don't throw. Write a sensor for the outcome it describes."
	if d.Message != want {
		t.Errorf("message got %q", d.Message)
	}
	if d.Span.StartLine != 3 || d.Span.StartCol != 1 || d.Span.EndLine != 4 || d.Span.EndCol != 20 {
		t.Errorf("span got %+v", d.Span)
	}
}

func TestTheLevelDecidesOffReportsNothingWarnAWarningErrorAnError(t *testing.T) {
	source := "Alice deposits 100.\n"
	severities := func(levels DiagnosticLevels) []Severity {
		out := []Severity{}
		for _, d := range withoutSensor(t, source, levels) {
			out = append(out, d.Severity)
		}
		return out
	}
	at := func(level DiagnosticLevel) []Severity {
		return severities(DiagnosticLevels{"example-without-sensor": level})
	}
	if got := at(LevelOff); len(got) != 0 {
		t.Errorf("off: got %v", got)
	}
	if got := at(LevelWarn); !reflect.DeepEqual(got, []Severity{SeverityWarning}) {
		t.Errorf("warn: got %v", got)
	}
	if got := at(LevelError); !reflect.DeepEqual(got, []Severity{SeverityError}) {
		t.Errorf("error: got %v", got)
	}
	// Left out — an empty map, a nil one, or plain Plan — it is a warning.
	for name, levels := range map[string]DiagnosticLevels{"empty": {}, "nil": nil} {
		if got := severities(levels); !reflect.DeepEqual(got, []Severity{SeverityWarning}) {
			t.Errorf("%s levels: got %v", name, got)
		}
	}
	plain := Plan(Parse("bank.md", source), sensorBank(t), EmptyWorkspace()).Diagnostics
	if len(plain) != 1 || plain[0].Code != CodeExampleWithoutSensor || plain[0].Severity != SeverityWarning {
		t.Errorf("Plan: got %+v", plain)
	}
}

func TestAnExampleWithASensorIsNotReportedWhereverTheSensorSits(t *testing.T) {
	for _, source := range []string{
		"Alice deposits 100.\nAlice's balance is 70.\n",
		"Alice's balance is 70.\nAlice deposits 100.\n",
	} {
		if found := withoutSensor(t, source, nil); len(found) != 0 {
			t.Errorf("%q: got %+v", source, found)
		}
	}
}

func TestEachExampleWithoutASensorIsReportedOnItsOwnInDocumentOrder(t *testing.T) {
	source := "Alice deposits 100.\n\n---\n\nBob deposits 5.\nBob's balance is 70.\n\n---\n\nCarol withdraws 1.\n"
	lines := []int{}
	for _, d := range withoutSensor(t, source, nil) {
		lines = append(lines, d.Span.StartLine)
	}
	if !reflect.DeepEqual(lines, []int{1, 10}) {
		t.Errorf("got lines %v", lines)
	}
}

func TestAnExpectedToFailExampleNeedsNoSensorItsFailureIsTheOutcome(t *testing.T) {
	if found := withoutSensor(t, "Alice withdraws 30.\n\n```error\nInsufficient funds\n```\n", nil); len(found) != 0 {
		t.Errorf("got %+v", found)
	}
}

// A step registered without a role settles nothing either way.
func TestAnExampleHoldingAStepWithNoRoleIsNotReported(t *testing.T) {
	if found := withoutSensor(t, "Alice deposits 100.\nAlice closes the account.\n", nil); len(found) != 0 {
		t.Errorf("got %+v", found)
	}
}

func diagnosticCodes(diagnostics []Diagnostic) []string {
	out := []string{}
	for _, d := range diagnostics {
		out = append(out, d.Code.String())
	}
	return out
}

// The ambiguous sentence is not planned, and it may be the sensor.
func TestNoExampleIsReportedWhileTheOathHasAnErrorAtAnyLevel(t *testing.T) {
	registry, err := AddStep(sensorBank(t), "Alice's balance is 70", "more.steps.go", 1, NoopHandler(), sensorKind())
	if err != nil {
		t.Fatal(err)
	}
	source := "Alice deposits 100.\nAlice's balance is 70.\n\n---\n\nBob deposits 5.\n"
	result := PlanWithLevels(Parse("bank.md", source), registry, EmptyWorkspace(),
		DiagnosticLevels{"example-without-sensor": LevelError})
	if got := diagnosticCodes(result.Diagnostics); !reflect.DeepEqual(got, []string{"ambiguous-match"}) {
		t.Errorf("got %v", got)
	}
}

func TestItIsReportedAfterEveryOtherDiagnosticOfTheOath(t *testing.T) {
	source := "- Alice deposits 100.\n\n<!-- @slow -->\n- Alice withdraws 30.\n"
	result := Plan(Parse("bank.md", source), sensorBank(t), EmptyWorkspace())
	want := []string{"tag-merges-into-example", "example-without-sensor"}
	if got := diagnosticCodes(result.Diagnostics); !reflect.DeepEqual(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
}

func TestAHeaderBoundTableIsReportedOnceAtItsBindingParagraph(t *testing.T) {
	table := "\n\n| debtor | creditor |\n| --- | --- |\n| Alice | Bob |\n| Bob | Carol |\n"
	if found := withoutSensor(t, "debtor owes creditor"+table, nil); len(found) != 0 {
		t.Errorf("a bound sensor: got %+v", found)
	}
	found := withoutSensor(t, "debtor pays creditor"+table, nil)
	if len(found) != 1 {
		t.Fatalf("a bound stimulus: expected 1 diagnostic, got %+v", found)
	}
	span := found[0].Span
	if span.StartLine != 1 || span.StartCol != 1 || span.EndLine != 1 || span.EndCol != 21 {
		t.Errorf("span got %+v", span)
	}
}
