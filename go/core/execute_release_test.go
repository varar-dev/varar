package core

import (
	"errors"
	"reflect"
	"strings"
	"testing"
)

// ADR 0021: the core calls Release once per created state, after the last step,
// whatever happened, step files last created first.

type releaseCall struct {
	file    string
	state   any
	failure *StepFailure
}

// recorder is an ExampleStates that records every Release, creates a state
// named after its file (or fails, for a file in createErrors), and returns
// releaseErrors[file] from Release.
type recorder struct {
	created       []string
	calls         []releaseCall
	createErrors  map[string]error
	releaseErrors map[string]error
	releasePanics map[string]any
}

func (r *recorder) Create(file string) (any, error) {
	r.created = append(r.created, file)
	if err := r.createErrors[file]; err != nil {
		return nil, err
	}
	return "state of " + file, nil
}

func (r *recorder) Release(file string, state any, failure *StepFailure) []error {
	r.calls = append(r.calls, releaseCall{file, state, failure})
	if p := r.releasePanics[file]; p != nil {
		panic(p)
	}
	if err := r.releaseErrors[file]; err != nil {
		return []error{err}
	}
	return nil
}

func (r *recorder) files() []string {
	var files []string
	for _, c := range r.calls {
		files = append(files, c.file)
	}
	return files
}

type testStep struct {
	expression string
	file       string
	kind       StepKind
	handler    HandlerFunc
}

func stimulusIn(expression, file string, handler HandlerFunc) testStep {
	return testStep{expression, file, Stimulus, handler}
}

func pass(any, []Value) (any, error) { return nil, nil }

func runOneExample(t *testing.T, source string, states *recorder, steps ...testStep) *StepFailure {
	t.Helper()
	registry := CreateRegistry()
	for _, s := range steps {
		kind := s.kind
		var err error
		registry, err = AddStep(registry, s.expression, s.file, 1, NewHandler(s.handler), &kind)
		if err != nil {
			t.Fatal(err)
		}
	}
	plan := Plan(Parse("x.md", source), registry, EmptyWorkspace())
	queue := CollectExamples(plan, ExecutePorts{States: func() ExampleStates { return states }})
	if len(queue) != 1 {
		t.Fatalf("expected one example, got %d", len(queue))
	}
	return queue[0].Run()
}

func TestAPassingExampleReleasesEachCreatedStateLastCreatedFirstWithNoFailure(t *testing.T) {
	rec := &recorder{}
	failure := runOneExample(t, "a. b.", rec, stimulusIn("a", "a.go", pass), stimulusIn("b", "b.go", pass))
	if failure != nil {
		t.Fatalf("expected a pass, got %+v", failure)
	}
	if got := rec.files(); !reflect.DeepEqual(got, []string{"b.go", "a.go"}) {
		t.Errorf("released %v", got)
	}
	for _, c := range rec.calls {
		if c.failure != nil {
			t.Errorf("release of %s saw a failure", c.file)
		}
	}
}

func TestAStepFileWhoseStepsDidNotRunIsNeverCreatedSoNeverReleased(t *testing.T) {
	rec := &recorder{}
	failure := runOneExample(t, "a. b.", rec,
		stimulusIn("a", "a.go", func(any, []Value) (any, error) { return nil, errors.New("boom") }),
		stimulusIn("b", "b.go", pass))
	if failure == nil {
		t.Fatal("expected a failure")
	}
	if !reflect.DeepEqual(rec.created, []string{"a.go"}) || !reflect.DeepEqual(rec.files(), []string{"a.go"}) {
		t.Errorf("created %v, released %v", rec.created, rec.files())
	}
}

func TestReleaseSeesTheFailureAndReceivesTheStateTheLastStimulusReturned(t *testing.T) {
	rec := &recorder{}
	runOneExample(t, "a. b.", rec,
		stimulusIn("a", "a.go", func(any, []Value) (any, error) { return "next", nil }),
		stimulusIn("b", "a.go", func(any, []Value) (any, error) { return nil, errors.New("boom") }))
	if len(rec.calls) != 1 {
		t.Fatalf("calls: %+v", rec.calls)
	}
	call := rec.calls[0]
	if call.state != "next" {
		t.Errorf("state %v", call.state)
	}
	if call.failure == nil || call.failure.Error.Message() != "boom" {
		t.Errorf("failure %+v", call.failure)
	}
}

func TestAFactoryThatFailsFailsItsStepAndItsStepFileIsStillReleased(t *testing.T) {
	rec := &recorder{createErrors: map[string]error{"a.go": errors.New("no state")}}
	called := false
	failure := runOneExample(t, "a.", rec, stimulusIn("a", "a.go", func(any, []Value) (any, error) {
		called = true
		return nil, nil
	}))
	if called {
		t.Error("the step ran without its state")
	}
	if failure == nil || failure.Error.Kind != SEHandler || failure.Error.Message() != "no state" || failure.Location == nil {
		t.Fatalf("failure %+v", failure)
	}
	if len(rec.calls) != 1 || rec.calls[0].state != nil || rec.calls[0].failure.Error.Message() != "no state" {
		t.Errorf("calls %+v", rec.calls)
	}
}

func TestAnExampleWhoseExpectedFailureHappenedPassedSoReleaseSeesNoFailure(t *testing.T) {
	rec := &recorder{}
	failure := runOneExample(t, "a.\n\n```error\nboom\n```\n", rec,
		stimulusIn("a", "a.go", func(any, []Value) (any, error) { return nil, errors.New("boom") }))
	if failure != nil {
		t.Fatalf("expected a pass, got %+v", failure)
	}
	if len(rec.calls) != 1 || rec.calls[0].failure != nil {
		t.Errorf("calls %+v", rec.calls)
	}
}

func TestAReleaseErrorFailsAPassingExampleHoldingEveryError(t *testing.T) {
	rec := &recorder{
		releaseErrors: map[string]error{"a.go": errors.New("a jammed")},
		releasePanics: map[string]any{"b.go": "b jammed"},
	}
	failure := runOneExample(t, "a. b.", rec, stimulusIn("a", "a.go", pass), stimulusIn("b", "b.go", pass))
	if failure == nil || failure.Error.Kind != SERelease || failure.Location != nil {
		t.Fatalf("failure %+v", failure)
	}
	if got := messages(failure.ReleaseErrors); !reflect.DeepEqual(got, []string{"b jammed", "a jammed"}) {
		t.Errorf("release errors %v", got)
	}
	if want := "releasing the example's state failed 2 times:\n  - b jammed\n  - a jammed"; failure.Error.Message() != want {
		t.Errorf("message %q", failure.Error.Message())
	}
	own, released := ToExampleFailures(*failure, "x.md", 1)
	if own != nil || len(released) != 2 || released[0].Line != 1 || released[0].Message != "b jammed" {
		t.Errorf("payload %+v %+v", own, released)
	}
}

func TestAReleaseErrorRidesBesideAFailedExamplesOwnFailureNeverReplacingIt(t *testing.T) {
	rec := &recorder{releaseErrors: map[string]error{"a.go": errors.New("a jammed")}}
	failure := runOneExample(t, "a.", rec,
		stimulusIn("a", "a.go", func(any, []Value) (any, error) { return nil, errors.New("boom") }))
	if failure == nil || failure.Error.Kind != SEHandler || failure.Error.Message() != "boom" {
		t.Fatalf("failure %+v", failure)
	}
	if got := messages(failure.ReleaseErrors); !reflect.DeepEqual(got, []string{"a jammed"}) {
		t.Errorf("release errors %v", got)
	}
	own, released := ToExampleFailures(*failure, "x.md", 1)
	if own == nil || own.Message != "boom" || len(released) != 1 || !strings.Contains(released[0].Message, "a jammed") {
		t.Errorf("payload %+v %+v", own, released)
	}
}

func messages(errs []error) []string {
	out := make([]string, len(errs))
	for i, e := range errs {
		out[i] = e.Error()
	}
	return out
}
