package varar

import (
	"errors"
	"reflect"
	"testing"

	"github.com/varar-dev/varar/go/core"
)

// closer records its Close in log, reading the run's failure as it does.
type closer struct {
	name string
	log  *[]string
	run  *RunContext
	err  error
	boom any
}

func (c *closer) Close() error {
	entry := "close " + c.name
	if f := c.run.Failure(); f != nil {
		entry += " seeing " + f.Error()
	}
	*c.log = append(*c.log, entry)
	if c.boom != nil {
		panic(c.boom)
	}
	return c.err
}

func TestUseReturnsTheCloserAndReleaseClosesLastFirst(t *testing.T) {
	var log []string
	run := &RunContext{}
	a := &closer{name: "a", log: &log, run: run}
	if got := Use(run, a); got != a {
		t.Error("Use did not return the closer it was given")
	}
	run.Use(&closer{name: "b", log: &log, run: run})
	if errs := run.release(nil); len(errs) != 0 {
		t.Errorf("errors %v", errs)
	}
	if !reflect.DeepEqual(log, []string{"close b", "close a"}) {
		t.Errorf("log %v", log)
	}
}

func TestFailureIsNilUntilReleaseThenSetBeforeAnyCloserIsClosed(t *testing.T) {
	var log []string
	run := &RunContext{}
	run.Use(&closer{name: "a", log: &log, run: run})
	if run.Failure() != nil {
		t.Error("failure set while the example runs")
	}
	run.release(errors.New("it broke"))
	if !reflect.DeepEqual(log, []string{"close a seeing it broke"}) {
		t.Errorf("log %v", log)
	}
}

func TestOneFailingCloseDoesNotStopTheOthersAndEveryErrorIsReturned(t *testing.T) {
	var log []string
	run := &RunContext{}
	run.Use(&closer{name: "a", log: &log, run: run, err: errors.New("a failed")})
	run.Use(&closer{name: "b", log: &log, run: run, boom: "b panicked"})
	run.Use(&closer{name: "c", log: &log, run: run})
	errs := run.release(nil)
	if !reflect.DeepEqual(log, []string{"close c", "close b", "close a"}) {
		t.Errorf("log %v", log)
	}
	if len(errs) != 2 || errs[0].Error() != "b panicked" || errs[1].Error() != "a failed" {
		t.Errorf("errors %v", errs)
	}
}

func TestUseRefusesNilAndUseAfterRelease(t *testing.T) {
	run := &RunContext{}
	mustPanic(t, "Use(nil)", func() { run.Use(nil) })
	run.release(nil)
	var log []string
	mustPanic(t, "after the example's state was released", func() {
		run.Use(&closer{name: "late", log: &log, run: run})
	})
}

func TestStatesGivesEachStepFileOfEachExampleItsOwnRunContext(t *testing.T) {
	var log []string
	factory := func(file string, run *RunContext) (any, error) {
		Use(run, &closer{name: file, log: &log, run: run})
		if file == "broken" {
			return nil, errors.New("no state")
		}
		return file, nil
	}
	begin := States(factory)

	first := begin()
	if state, err := first.Create("x"); err != nil || state != "x" {
		t.Fatalf("create: %v %v", state, err)
	}
	if _, err := first.Create("broken"); err == nil {
		t.Fatal("expected the factory's error")
	}
	// A second example's states are its own.
	second := begin()
	if _, err := second.Create("x"); err != nil {
		t.Fatal(err)
	}

	failure := &core.StepFailure{Error: core.StepError{Kind: core.SEHandler, Handler: core.HandlerError{Message: "no state"}}}
	first.Release("broken", nil, failure)
	first.Release("x", "x", failure)
	if errs := first.Release("x", "x", nil); errs != nil {
		t.Errorf("a step file is released once, got %v", errs)
	}
	if !reflect.DeepEqual(log, []string{"close broken seeing no state", "close x seeing no state"}) {
		t.Errorf("log %v", log)
	}
	second.Release("x", "x", nil)
	if log[len(log)-1] != "close x" {
		t.Errorf("log %v", log)
	}
}

func TestStatesAcceptsTheFactoryThatTakesNoRunContext(t *testing.T) {
	states := States(func(file string) any { return file + "!" })()
	if state, err := states.Create("x"); err != nil || state != "x!" {
		t.Errorf("create: %v %v", state, err)
	}
	if errs := states.Release("x", "x!", nil); len(errs) != 0 {
		t.Errorf("errors %v", errs)
	}
}

func TestFailureIsAFailureError(t *testing.T) {
	var seen error
	run := &RunContext{}
	states := &exampleStates{factory: nil, runs: map[string]*RunContext{"x": run}}
	run.Use(closerFunc(func() error { seen = run.Failure(); return nil }))
	failure := core.StepFailure{Error: core.StepError{Kind: core.SEReturnShape, ReturnShapeMsg: "bad shape"}}
	states.Release("x", nil, &failure)
	var fe *core.FailureError
	if !errors.As(seen, &fe) || fe.Failure.Error.Kind != core.SEReturnShape || seen.Error() != "bad shape" {
		t.Errorf("seen %#v", seen)
	}
}

func TestTheFactoryReceivesTheGroupPickedForTheRun(t *testing.T) {
	var seen []string
	factory := func(file string, run *RunContext) (any, error) {
		seen = append(seen, run.Group())
		return file, nil
	}
	if _, err := GroupStates(factory, "browser")().Create("x"); err != nil {
		t.Fatal(err)
	}
	// No group picked: every example runs, and the factory sees none.
	if _, err := States(factory)().Create("x"); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(seen, []string{"browser", ""}) {
		t.Errorf("seen %q", seen)
	}
}

type closerFunc func() error

func (f closerFunc) Close() error { return f() }
