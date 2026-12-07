package varar

import (
	"io"
	"slices"
	"sync"

	"github.com/varar-dev/varar/go/core"
)

// What a state factory receives: the run context of one example (ADR 0021).
//
// A factory that acquires something — a server, a browser page, a database
// connection — hands it to Use, which remembers it for this example. When the
// example ends, whatever happened, Varar closes what was used, last first,
// through Go's own release protocol: io.Closer. Release is registered when the
// resource is acquired, so it does not depend on what later stimuli make of
// the state.
//
//	func State(file string, run *varar.RunContext) (any, error) {
//	    db, err := openDB()
//	    if err != nil {
//	        return nil, err
//	    }
//	    return Ctx{DB: varar.Use(run, db)}, nil
//	}

// RunContext is one example's run, as one step file's factory sees it.
type RunContext struct {
	group    string
	mu       sync.Mutex
	closers  []io.Closer
	failure  error
	released bool
}

// Use registers closer to be closed when the example ends, after its last step,
// whatever happened. Closers are closed in reverse order of registration. A
// non-nil error from Close — or a panic in it — is a release error: reported
// beside the example's own failure, never instead of it, and it fails an
// example that otherwise passed. Use panics on a nil closer, and when the
// example's state has already been released.
func (r *RunContext) Use(closer io.Closer) {
	if closer == nil {
		panic("varar: Use(nil): Use takes a value to close when the example ends")
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.released {
		panic("varar: Use was called after the example's state was released")
	}
	r.closers = append(r.closers, closer)
}

// Use is RunContext.Use that returns closer, typed as it was given, so a
// factory can acquire and register in one expression:
//
//	door := varar.Use(run, openDoor())
func Use[T io.Closer](run *RunContext, closer T) T {
	run.Use(closer)
	return closer
}

// Group is the group picked for this run with VARAR_GROUP (ADR 0020), or ""
// when none was: every example runs. One switch can then drive both which
// examples run and which driver the state is assembled from:
//
//	func State(file string, run *varar.RunContext) (any, error) {
//	    level := run.Group()
//	    if level == "" {
//	        level = "direct"
//	    }
//	    return Ctx{Library: openDriver(level)}, nil
//	}
func (r *RunContext) Group() string { return r.group }

// Failure is what failed the example: the error a step returned or panicked
// with, or the mismatch for a sensor (a *core.FailureError, to errors.As for
// the details). It is nil while the example runs and when it passed, and set
// before any closer is closed, so a Close can capture evidence (a screenshot,
// a server log). Reading it cannot change the verdict.
func (r *RunContext) Failure() error {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.failure
}

// release closes everything Use was given, last first, after recording
// failure. One Close that fails does not stop the others; every error is
// returned.
func (r *RunContext) release(failure error) []error {
	r.mu.Lock()
	r.failure = failure
	r.released = true
	closers := slices.Clone(r.closers)
	r.closers = nil
	r.mu.Unlock()

	var errs []error
	for i := len(closers) - 1; i >= 0; i-- {
		if err := closeOne(closers[i]); err != nil {
			errs = append(errs, err)
		}
	}
	return errs
}

func closeOne(closer io.Closer) (err error) {
	defer func() {
		if p := recover(); p != nil {
			err = core.PanicError(p)
		}
	}()
	return closer.Close()
}

// StateFactory is the fresh state of a step file for one example, given that
// example's run context: the Go analogue of the factory TypeScript passes to
// steps(). An error fails the step that needed the state, and whatever the
// factory registered with Use before failing is still closed.
type StateFactory func(file string, run *RunContext) (any, error)

// Factory is either form of state factory an adapter accepts: the original
// func(file string) any, whose states acquire nothing, or a StateFactory.
type Factory interface {
	func(file string) any | func(file string, run *RunContext) (any, error) | StateFactory
}

// States is the core's per-example state port (core.ExecutePorts.States) for
// factory: each example gets fresh run contexts, one per step file, released
// when the example ends.
func States[F Factory](factory F) func() core.ExampleStates {
	return GroupStates(factory, "")
}

// GroupStates is States for a run that picked group (ADR 0020): every run
// context it creates carries the group. An empty group is no group.
func GroupStates[F Factory](factory F, group string) func() core.ExampleStates {
	create := asStateFactory(factory)
	return func() core.ExampleStates {
		return &exampleStates{factory: create, group: group, runs: map[string]*RunContext{}}
	}
}

func asStateFactory[F Factory](factory F) StateFactory {
	switch f := any(factory).(type) {
	case func(string) any:
		return func(file string, _ *RunContext) (any, error) { return f(file), nil }
	case func(string, *RunContext) (any, error):
		return f
	case StateFactory:
		return f
	}
	panic("varar: unsupported state factory")
}

type exampleStates struct {
	factory StateFactory
	group   string
	runs    map[string]*RunContext
}

func (e *exampleStates) Create(file string) (any, error) {
	run := &RunContext{group: e.group}
	e.runs[file] = run
	return e.factory(file, run)
}

func (e *exampleStates) Release(file string, _ any, failure *core.StepFailure) []error {
	run, ok := e.runs[file]
	if !ok {
		return nil
	}
	delete(e.runs, file)
	var seen error
	if failure != nil {
		seen = &core.FailureError{Failure: *failure}
	}
	return run.release(seen)
}
