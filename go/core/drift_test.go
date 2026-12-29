package core

import (
	"fmt"
	"reflect"
	"sort"
	"strings"
	"testing"
)

// Port of drift.test.ts / DriftTest.java (unit-gated; drift has no golden).

func stimulusKind() *StepKind { k := Stimulus; return &k }
func sensorKind() *StepKind   { k := Sensor; return &k }

func reg(withStep bool) Registry {
	r := CreateRegistry()
	if withStep {
		next, err := AddStep(r, "I withdraw {int}", "steps.ts", 1, NoopHandler(), stimulusKind())
		if err != nil {
			panic(err)
		}
		return next
	}
	return r
}

func romanReg(withStep bool) Registry {
	r := CreateRegistry()
	if withStep {
		next, err := AddStep(r, "a decimal and a roman number", "steps.ts", 1, NoopHandler(), sensorKind())
		if err != nil {
			panic(err)
		}
		return next
	}
	return r
}

func planOf(source string, r Registry) ExecutionPlan {
	return Plan(Parse("w.md", source), r, EmptyWorkspace())
}

func bare(drifts []Drifted) []string {
	out := []string{}
	for _, d := range drifts {
		out = append(out, fmt.Sprintf("%s@%d", d.Name, d.Line))
	}
	return out
}

type memoryStore struct {
	contents *string
}

func (m *memoryStore) Read() (string, bool) {
	if m.contents == nil {
		return "", false
	}
	return *m.contents, true
}
func (m *memoryStore) Write(c string) { s := c; m.contents = &s }

func libraryLock() LockFile {
	return LockFile{Version: 3, Oaths: map[string]OathBaseline{
		"library.md":  {Paragraphs: []string{"I check out", "I return it", "I check out"}},
		"consumed.md": {Paragraphs: []string{}},
	}}
}

func TestLiveExamplesRecordsOnePerParagraph(t *testing.T) {
	doc := Parse("w.md", "I withdraw 40.")
	got := LiveExamples(doc, planOf("I withdraw 40.", reg(true)))
	want := []string{"I withdraw 40"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
}

func TestANeverMatchedParagraphIsNotRecorded(t *testing.T) {
	doc := Parse("w.md", "Just some prose.")
	if got := LiveExamples(doc, planOf("Just some prose.", reg(true))); len(got) != 0 {
		t.Errorf("got %v", got)
	}
}

func TestDeriveOathBaselineRecordsTheLiveParagraphTextsAndNothingElse(t *testing.T) {
	source := "I withdraw 40."
	doc := Parse("w.md", source)
	baseline := DeriveOathBaseline(doc, planOf(source, reg(true)))
	want := OathBaseline{Paragraphs: []string{"I withdraw 40"}}
	if !reflect.DeepEqual(baseline, want) {
		t.Errorf("got %v, want %v", baseline, want)
	}
}

func TestNoBaselineMeansNoDrift(t *testing.T) {
	doc := Parse("w.md", "I withdraw 40.")
	if d := DetectDrift(nil, doc, planOf("I withdraw 40.", reg(true))); len(d) != 0 {
		t.Errorf("expected no drift, got %v", bare(d))
	}
}

func TestRenamedStepDrifts(t *testing.T) {
	source := "I withdraw 40."
	doc := Parse("w.md", source)
	baseline := DeriveOathBaseline(doc, planOf(source, reg(true)))
	got := bare(DetectDrift(&baseline, doc, planOf(source, reg(false))))
	if !reflect.DeepEqual(got, []string{"I withdraw 40@1"}) {
		t.Errorf("got %v", got)
	}
}

func TestInPlaceTypoDrifts(t *testing.T) {
	before := "I withdraw 40."
	baseline := DeriveOathBaseline(Parse("w.md", before), planOf(before, reg(true)))
	after := "I withdrraw 40."
	afterDoc := Parse("w.md", after)
	got := bare(DetectDrift(&baseline, afterDoc, planOf(after, reg(true))))
	if !reflect.DeepEqual(got, []string{"I withdraw 40@1"}) {
		t.Errorf("got %v", got)
	}
}

func TestDeletedParagraphIsNotDrift(t *testing.T) {
	before := "I withdraw 40."
	baseline := DeriveOathBaseline(Parse("w.md", before), planOf(before, reg(true)))
	afterDoc := Parse("w.md", "")
	if d := DetectDrift(&baseline, afterDoc, planOf("", reg(true))); len(d) != 0 {
		t.Errorf("expected no drift, got %v", bare(d))
	}
}

func TestMovingAndRewordingStillMatchingDoesNotDrift(t *testing.T) {
	before := "I withdraw 40.\n\nI withdraw 10."
	baseline := DeriveOathBaseline(Parse("w.md", before), planOf(before, reg(true)))
	after := "I withdraw 11.\n\nI withdraw 40."
	if d := DetectDrift(&baseline, Parse("w.md", after), planOf(after, reg(true))); len(d) != 0 {
		t.Errorf("expected no drift, got %v", bare(d))
	}
}

func TestMoveRewordProseOnOldLineNoFalsePositive(t *testing.T) {
	before := "I withdraw 40."
	baseline := DeriveOathBaseline(Parse("w.md", before), planOf(before, reg(true)))
	after := "Just some notes.\n\nI withdraw 41."
	if d := DetectDrift(&baseline, Parse("w.md", after), planOf(after, reg(true))); len(d) != 0 {
		t.Errorf("expected no drift, got %v", bare(d))
	}
}

func TestRewrittenPastRecognitionIsNotDrift(t *testing.T) {
	before := "I withdraw 40."
	baseline := DeriveOathBaseline(Parse("w.md", before), planOf(before, reg(true)))
	after := "The branch closed years ago."
	if d := DetectDrift(&baseline, Parse("w.md", after), planOf(after, reg(true))); len(d) != 0 {
		t.Errorf("expected no drift, got %v", bare(d))
	}
}

// depositWithdrawReg registers I withdraw, plus I deposit when withDeposit.
func depositWithdrawReg(t *testing.T, withDeposit bool) Registry {
	t.Helper()
	r := CreateRegistry()
	if withDeposit {
		next, err := AddStep(r, "I deposit {int}", "steps.ts", 1, NoopHandler(), stimulusKind())
		if err != nil {
			t.Fatal(err)
		}
		r = next
	}
	next, err := AddStep(r, "I withdraw {int}", "steps.ts", 2, NoopHandler(), stimulusKind())
	if err != nil {
		t.Fatal(err)
	}
	return next
}

// Two list items that merge into one example are each a live baseline entry,
// and deleting one step def drifts only the now-prose paragraph (ADR 0012).
func TestMergedExampleListItemsAreEachLive(t *testing.T) {
	source := "- I deposit 100.\n- I withdraw 40."
	doc := Parse("w.md", source)
	plan := Plan(doc, depositWithdrawReg(t, true), EmptyWorkspace())
	// One planned example (the two items merged), but two live entries.
	if len(plan.Examples) != 1 {
		t.Fatalf("expected 1 planned example, got %d", len(plan.Examples))
	}
	got := LiveExamples(doc, plan)
	want := []string{"I deposit 100", "I withdraw 40"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("live got %v, want %v", got, want)
	}
}

// ADR 0022: the baseline lists paragraphs, not examples, so it is the same
// whether two paragraphs are one example or two.
func TestTwoParagraphsThatAreTwoExamplesLeaveTheSameBaseline(t *testing.T) {
	source := "I deposit 100.\n\nI withdraw 40."
	doc := Parse("w.md", source)
	plan := Plan(doc, depositWithdrawReg(t, true), EmptyWorkspace())
	if len(plan.Examples) != 2 {
		t.Fatalf("expected 2 planned examples, got %d", len(plan.Examples))
	}
	want := []string{"I deposit 100", "I withdraw 40"}
	if got := LiveExamples(doc, plan); !reflect.DeepEqual(got, want) {
		t.Errorf("live got %v, want %v", got, want)
	}
	merged := OathBaseline{Paragraphs: []string{"I deposit 100", "I withdraw 40"}}
	if got := DetectDrift(&merged, doc, plan); len(got) != 0 {
		t.Errorf("drift got %v", got)
	}
	if got := NewExamples(&merged, doc, plan); len(got) != 0 {
		t.Errorf("new examples got %v", got)
	}
}

func TestDeletingOneStepOfMergedExampleDriftsOnlyNowProseParagraph(t *testing.T) {
	source := "I deposit 100.\n\nI withdraw 40."
	doc := Parse("w.md", source)
	baseline := DeriveOathBaseline(doc, Plan(doc, depositWithdrawReg(t, true), EmptyWorkspace()))
	// The deposit step is gone: its paragraph becomes prose, splitting the
	// example. The withdraw paragraph is still live; the deposit one drifts.
	got := bare(DetectDrift(&baseline, doc, Plan(doc, depositWithdrawReg(t, false), EmptyWorkspace())))
	if !reflect.DeepEqual(got, []string{"I deposit 100@1"}) {
		t.Errorf("got %v", got)
	}
}

const roman = "Each row gives a decimal and a roman number:\n\n| decimal | roman |\n| ------: | :---- |\n| 3 | III |\n| 9 | IX |\n"

func TestHeaderBoundRecordsBindingOnce(t *testing.T) {
	doc := Parse("r.md", roman)
	got := LiveExamples(doc, Plan(doc, romanReg(true), EmptyWorkspace()))
	want := []string{"Each row gives a decimal and a roman number:"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
}

func TestHeaderBoundBindingThatStopsMatchingDrifts(t *testing.T) {
	doc := Parse("r.md", roman)
	baseline := DeriveOathBaseline(doc, Plan(doc, romanReg(true), EmptyWorkspace()))
	got := bare(DetectDrift(&baseline, doc, Plan(doc, romanReg(false), EmptyWorkspace())))
	if !reflect.DeepEqual(got, []string{"Each row gives a decimal and a roman number:@1"}) {
		t.Errorf("got %v", got)
	}
}

func TestReconcileRecordsThenReportsAndPreservesOnDrift(t *testing.T) {
	source := "I withdraw 40."
	doc := Parse("w.md", source)
	store := &memoryStore{}
	if d := ReconcileDrift(store, "w.md", doc, planOf(source, reg(true)), false); len(d) != 0 {
		t.Fatalf("expected clean first run, got %v", bare(d))
	}
	beforeLock := *store.contents
	drifts := ReconcileDrift(store, "w.md", doc, planOf(source, reg(false)), false)
	if !reflect.DeepEqual(bare(drifts), []string{"I withdraw 40@1"}) {
		t.Errorf("got %v", bare(drifts))
	}
	if *store.contents != beforeLock {
		t.Errorf("lock should be preserved while unacknowledged")
	}
}

func TestReconcileUpdateModeAcceptsDrift(t *testing.T) {
	source := "I withdraw 40."
	doc := Parse("w.md", source)
	store := &memoryStore{}
	ReconcileDrift(store, "w.md", doc, planOf(source, reg(true)), false)
	if d := ReconcileDrift(store, "w.md", doc, planOf(source, reg(false)), true); len(d) != 0 {
		t.Errorf("update mode should accept drift, got %v", bare(d))
	}
	lock := ParseLockFile(*store.contents)
	if lock == nil || len(lock.Oaths["w.md"].Paragraphs) != 0 {
		t.Errorf("expected no paragraphs after update-mode reconcile")
	}
}

func TestReconcileRecordsTheLiveParagraphsOnTheFirstRun(t *testing.T) {
	source := "I withdraw 40."
	doc := Parse("w.md", source)
	store := &memoryStore{}
	if d := ReconcileDrift(store, "w.md", doc, planOf(source, reg(true)), false); len(d) != 0 {
		t.Fatalf("expected clean first run, got %v", bare(d))
	}
	lock := ParseLockFile(*store.contents)
	if lock == nil || !reflect.DeepEqual(lock.Oaths["w.md"].Paragraphs, []string{"I withdraw 40"}) {
		t.Errorf("got %v", lock)
	}
}

func TestParseRoundTripsValidLock(t *testing.T) {
	lock := libraryLock()
	parsed := ParseLockFile(StringifyLockFile(lock))
	if parsed == nil || !reflect.DeepEqual(*parsed, lock) {
		t.Errorf("got %v, want %v", parsed, lock)
	}
}

func TestStringifyWritesOneParagraphPerLinePathsSortedABarePathForNone(t *testing.T) {
	lock := LockFile{Version: 3, Oaths: map[string]OathBaseline{
		"zebra.md": {Paragraphs: []string{"I stripe", "I gallop"}},
		"alpha.md": {Paragraphs: []string{}},
	}}
	want := LockHeader + "\nalpha.md\nzebra.md\tI stripe\nzebra.md\tI gallop\n"
	if got := StringifyLockFile(lock); got != want {
		t.Errorf("got:\n%q\nwant:\n%q", got, want)
	}
}

func TestLockHeaderIsExact(t *testing.T) {
	want := "# varar.lock v3 \u2014 generated by Varar; commit it. See https://varar.dev/reference/examples/#drift-detection"
	if LockHeader != want {
		t.Errorf("got %q", LockHeader)
	}
}

func TestParseIgnoresBlankAndCommentLinesAndCRLF(t *testing.T) {
	text := LockHeader + "\r\n\r\n# a note\r\nw.md\tI withdraw 40\r\n"
	want := LockFile{Version: 3, Oaths: map[string]OathBaseline{"w.md": {Paragraphs: []string{"I withdraw 40"}}}}
	if got := ParseLockFile(text); got == nil || !reflect.DeepEqual(*got, want) {
		t.Errorf("got %v", got)
	}
}

func TestParseRejectsMalformedInput(t *testing.T) {
	bad := []string{
		"not a lock",
		"w.md\tI withdraw 40\n",             // no header
		LockHeader + "\n\tI withdraw 40\n",  // no path
		"{}",                                // JSON, but not a version 2 lock
		`{"version":1,"specs":{}}`,          // old version-1 format
		`{"version":2,"oaths":{"a.md":{}}}`, // no examples
	}
	for _, s := range bad {
		if ParseLockFile(s) != nil {
			t.Errorf("expected nil for %q", s)
		}
	}
}

// ADR 0017: a version 2 varar.lock.json still reads while a project migrates.
// Only the names survive; sourceHash was never read and line only broke ties.
func TestParseReadsAVersion2LockAsParagraphTexts(t *testing.T) {
	legacy := `{"version":2,"oaths":{"w.md":{"sourceHash":"fnv1a:1a2b3c4d","examples":[{"name":"I withdraw 40","line":1},{"name":"I withdraw 10","line":3}]}}}`
	want := LockFile{Version: 3, Oaths: map[string]OathBaseline{"w.md": {Paragraphs: []string{"I withdraw 40", "I withdraw 10"}}}}
	if got := ParseLockFile(legacy); got == nil || !reflect.DeepEqual(*got, want) {
		t.Errorf("got %v", got)
	}
}

// Without a line, repeated paragraphs pair up by occurrence: the k-th repeat in
// the lock is the k-th equally similar paragraph in the document, so each one
// drifts at its own place instead of all of them at the first copy.
func TestRepeatedParagraphsThatStopMatchingEachDriftAtTheirOwnOccurrence(t *testing.T) {
	source := "I withdraw 40.\n\n---\n\nI withdraw 40.\n\n---\n\nI withdraw 40."
	doc := Parse("w.md", source)
	baseline := DeriveOathBaseline(doc, planOf(source, reg(true)))
	if !reflect.DeepEqual(baseline.Paragraphs, []string{"I withdraw 40", "I withdraw 40", "I withdraw 40"}) {
		t.Fatalf("baseline %v", baseline.Paragraphs)
	}
	got := bare(DetectDrift(&baseline, doc, planOf(source, reg(false))))
	if !reflect.DeepEqual(got, []string{"I withdraw 40@1", "I withdraw 40@5", "I withdraw 40@9"}) {
		t.Errorf("got %v", got)
	}
}

func TestALockListingAParagraphMoreOftenThanTheDocumentReusesTheLastCopy(t *testing.T) {
	source := "I withdraw 40."
	doc := Parse("w.md", source)
	baseline := OathBaseline{Paragraphs: []string{"I withdraw 40", "I withdraw 40"}}
	got := bare(DetectDrift(&baseline, doc, planOf(source, reg(false))))
	if !reflect.DeepEqual(got, []string{"I withdraw 40@1", "I withdraw 40@1"}) {
		t.Errorf("got %v", got)
	}
}

func TestDriftMessageNamesTheParagraph(t *testing.T) {
	d := Drifted{Name: "I withdraw 40", Line: 1, Span: spanFromOffsets("I withdraw 40.", 0, 13)}
	msg := DriftMessage(d)
	if !strings.Contains(msg, "I withdraw 40") {
		t.Errorf("message missing name: %q", msg)
	}
	if strings.TrimSpace(msg) == "" {
		t.Errorf("empty message")
	}
}

// ---- Pruning baselines for oaths that no longer exist (#70) ----

// A lock carrying two oaths, one of which the docs globs no longer match — the
// state a deleted or moved .md leaves behind.
func lockWithStalePath() string {
	source := "I withdraw 40."
	doc := Parse("w.md", source)
	baseline := DeriveOathBaseline(doc, Plan(doc, reg(true), EmptyWorkspace()))
	return StringifyLockFile(LockFile{
		Version: 3,
		Oaths:   map[string]OathBaseline{"varar/w.md": baseline, "w.md": baseline},
	})
}

func lockPaths(t *testing.T, contents string) []string {
	t.Helper()
	lock := ParseLockFile(contents)
	if lock == nil {
		t.Fatalf("could not parse lock: %q", contents)
	}
	var paths []string
	for path := range lock.Oaths {
		paths = append(paths, path)
	}
	sort.Strings(paths)
	return paths
}

func TestPruneLockFileKeepsOnlyThePathsItIsGiven(t *testing.T) {
	lock := ParseLockFile(lockWithStalePath())
	pruned := PruneLockFile(*lock, []string{"varar/w.md"})
	if got := lockPaths(t, StringifyLockFile(pruned)); !reflect.DeepEqual(got, []string{"varar/w.md"}) {
		t.Errorf("got %v", got)
	}
}

func TestPruneReportsStalePathsWithoutUpdateAndDoesNotWrite(t *testing.T) {
	contents := lockWithStalePath()
	store := &memoryStore{contents: &contents}
	before := *store.contents

	if got := PruneBaselines(store, []string{"varar/w.md"}, false); !reflect.DeepEqual(got, []string{"w.md"}) {
		t.Errorf("got %v", got)
	}
	// Reporting is not deleting: nothing is removed behind the author's back.
	if *store.contents != before {
		t.Errorf("store was written")
	}
}

func TestPruneDropsStalePathsUnderUpdate(t *testing.T) {
	contents := lockWithStalePath()
	store := &memoryStore{contents: &contents}

	if got := PruneBaselines(store, []string{"varar/w.md"}, true); !reflect.DeepEqual(got, []string{"w.md"}) {
		t.Errorf("got %v", got)
	}
	if got := lockPaths(t, *store.contents); !reflect.DeepEqual(got, []string{"varar/w.md"}) {
		t.Errorf("got %v", got)
	}
}

func TestPruneLeavesALockWithNoStalePathsUntouched(t *testing.T) {
	contents := lockWithStalePath()
	store := &memoryStore{contents: &contents}
	before := *store.contents

	if got := PruneBaselines(store, []string{"varar/w.md", "w.md"}, true); len(got) != 0 {
		t.Errorf("got %v", got)
	}
	// Byte-identical, not merely equivalent — an unnecessary rewrite would show
	// up as a spurious diff in every consumer's working tree.
	if *store.contents != before {
		t.Errorf("store was rewritten")
	}
}

func TestPruneIsANoOpWhenThereIsNoBaselineYet(t *testing.T) {
	store := &memoryStore{}
	if got := PruneBaselines(store, []string{"varar/w.md"}, true); len(got) != 0 {
		t.Errorf("got %v", got)
	}
	if store.contents != nil {
		t.Errorf("store was written")
	}
}

// ---- Consumed sections (ADR 0016) are neither live nor drifted (#117) -------

func marketReg(withBuy bool) Registry {
	r, err := AddStep(CreateRegistry(), "the market is open", "steps.ts", 1, NoopHandler(), stimulusKind())
	if err != nil {
		panic(err)
	}
	if withBuy {
		r, err = AddStep(r, "I buy {int} shares", "steps.ts", 2, NoopHandler(), stimulusKind())
		if err != nil {
			panic(err)
		}
	}
	return r
}

const hoisted = "## The market\n\nNow the market is open.\n\n## Buying\n\n[The market](#the-market)\n\nI buy 3 shares.\n"

func TestHoistingSetupIntoASameFileReferencedSectionIsNotDrift(t *testing.T) {
	before := "## Buying\n\nNow the market is open. I buy 3 shares.\n"
	beforeDoc := Parse("m.md", before)
	baseline := DeriveOathBaseline(beforeDoc, Plan(beforeDoc, marketReg(true), BuildWorkspace([]Doc{beforeDoc})))
	doc := Parse("m.md", hoisted)
	// The old paragraph's closest match is now the consumed setup sentence: it
	// still runs, spliced in at the reference, so nothing drifted.
	got := bare(DetectDrift(&baseline, doc, Plan(doc, marketReg(true), BuildWorkspace([]Doc{doc}))))
	if len(got) != 0 {
		t.Errorf("got %v, want no drift", got)
	}
}

func TestAConsumedSectionIsNotRecordedAsWhenTheWholeFileIsReferenced(t *testing.T) {
	doc := Parse("m.md", hoisted)
	p := Plan(doc, marketReg(true), BuildWorkspace([]Doc{doc}))
	slices := []string{}
	for _, s := range p.Consumed {
		slices = append(slices, hoisted[s.StartOffset:s.EndOffset])
	}
	if want := []string{"Now the market is open."}; !reflect.DeepEqual(slices, want) {
		t.Errorf("consumed: got %v, want %v", slices, want)
	}
	got := LiveExamples(doc, p)
	if want := []string{"[The market](#the-market)", "I buy 3 shares"}; !reflect.DeepEqual(got, want) {
		t.Errorf("live: got %v, want %v", got, want)
	}
}

func TestAParagraphOutsideTheConsumedSectionStillDrifts(t *testing.T) {
	doc := Parse("m.md", hoisted)
	baseline := DeriveOathBaseline(doc, Plan(doc, marketReg(true), BuildWorkspace([]Doc{doc})))
	got := bare(DetectDrift(&baseline, doc, Plan(doc, marketReg(false), BuildWorkspace([]Doc{doc}))))
	if want := []string{"I buy 3 shares@9"}; !reflect.DeepEqual(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
}

// ---- New examples: the inverse of drift (#120) ------------------------------

func sensorReg(expression string) Registry {
	next, err := AddStep(CreateRegistry(), expression, "steps.ts", 1, NoopHandler(), sensorKind())
	if err != nil {
		panic(err)
	}
	return next
}

const capture = "A buyer pays once. When the payment is captured, each owner is due their share.\n\n" +
	"Maya pays, and the payment should be captured.\n"

func TestARenameThatTurnsExplanationIntoAnExampleReportsItAsNew(t *testing.T) {
	doc := Parse("t.md", capture)
	before := sensorReg("the payment should be captured")
	baseline := DeriveOathBaseline(doc, Plan(doc, before, EmptyWorkspace()))
	if want := []string{"Maya pays, and the payment should be captured"}; !reflect.DeepEqual(baseline.Paragraphs, want) {
		t.Fatalf("baseline: got %v, want %v", baseline.Paragraphs, want)
	}
	// Renamed to read as a claim. The example itself no longer matches (that is
	// drift), and the intro paragraph now does — nobody edited it.
	after := sensorReg("the payment is captured")
	got := NewExamples(&baseline, doc, Plan(doc, after, EmptyWorkspace()))
	want := []NewExample{{
		Text: "A buyer pays once. When the payment is captured, each owner is due their share",
		Line: 1,
	}}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
}

func TestAnExampleTheBaselineAlreadyKnowsEvenRewordedIsNotNew(t *testing.T) {
	doc := Parse("w.md", "I withdraw 40.")
	baseline := OathBaseline{Paragraphs: []string{"I withdraw 41"}}
	if got := NewExamples(&baseline, doc, planOf("I withdraw 40.", reg(true))); len(got) != 0 {
		t.Errorf("got %v", got)
	}
}

func TestNothingIsNewOnAFirstRunWhenThereIsNoBaseline(t *testing.T) {
	doc := Parse("w.md", "I withdraw 40.")
	if got := NewExamples(nil, doc, planOf("I withdraw 40.", reg(true))); len(got) != 0 {
		t.Errorf("got %v", got)
	}
}

func TestTheNewExampleNoticeNamesTheOathLineAndParagraph(t *testing.T) {
	got := NewExampleNotice("varar/t.md", NewExample{Text: "When the payment is captured", Line: 1})
	want := "varar: varar/t.md:1 became an example: \"When the payment is captured\" — if that sentence is explanation, reword it so it matches no step"
	if got != want {
		t.Errorf("got %q, want %q", got, want)
	}
}
