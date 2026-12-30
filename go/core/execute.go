package core

import (
	"fmt"
	"slices"
	"strings"
)

// The executor — port of execute.ts / execute.rs, on the full-replacement state
// model. Handlers are invoked via closures (no reflection); panics are recovered
// (the assertion-style failure channel). State is a Value, replaced wholesale by
// each stimulus.

// StepOutcome is a step's outcome in the conformance trace.
type StepOutcome int

const (
	OutcomePass StepOutcome = iota
	OutcomeFail
	OutcomeSkipped
)

// String is the wire string ("pass"/"fail"/"skipped").
func (o StepOutcome) String() string {
	switch o {
	case OutcomePass:
		return "pass"
	case OutcomeFail:
		return "fail"
	default:
		return "skipped"
	}
}

// StepObservation is one executed step's outcome. ExampleIndex is 0-based;
// Ordinal is 1-based.
type StepObservation struct {
	ExampleIndex int
	Ordinal      int
	Outcome      StepOutcome
	Error        *StepFailure
}

// ExecutePorts are the ports the executor needs. CreateContext maps a step-file
// to its fresh initial state (nil → Null per file); States, when set, replaces
// it with states that are also released (ADR 0021); Observer is optional
// per-step instrumentation; Reporter receives every planning diagnostic.
type ExecutePorts struct {
	Reporter      func(Diagnostic)
	CreateContext func(file string) any
	// States begins one example's run: the executor calls it once per example
	// and creates and releases that example's states through what it returns.
	// A fresh value per example is how a shell tells one example's resources
	// from another's, even when examples run concurrently.
	States   func() ExampleStates
	Observer func(StepObservation)
	// ResolveImage turns an image's path from the workspace root into the path
	// a comparator can open (ADR 0023). The core resolves nothing against a
	// filesystem; a shell that knows where the project is does. Without it a
	// comparator gets the path as planned.
	ResolveImage func(path string) string
}

// ExampleStates creates and releases the step-file states of ONE example's run
// (ADR 0021). Release is a side effect, so the core never performs it: it only
// calls this port.
type ExampleStates interface {
	// Create is the fresh state of file, the first time a step from it runs in
	// the example. An error (or a panic) fails the step that needed the state.
	Create(file string) (any, error)
	// Release releases what file's state acquired. It is called once for every
	// step file whose Create was called — also when Create failed, with a nil
	// state — after the last step, whatever happened, in reverse order of
	// creation. failure is what failed the example (nil when it passed),
	// decided before any release runs. Every error returned (or a panic) is
	// reported IN ADDITION to the example's own failure, never instead of it.
	Release(file string, state any, failure *StepFailure) []error
}

// contextStates adapts the release-less CreateContext port.
type contextStates struct{ ports ExecutePorts }

func (c contextStates) Create(file string) (any, error) { return createContext(c.ports, file), nil }

func (contextStates) Release(string, any, *StepFailure) []error { return nil }

// QueuedExample is one runnable example: its name and a callback that runs its steps.
type QueuedExample struct {
	Name string
	run  func() *StepFailure
}

// Run runs the example's steps; non-nil on the first failure.
func (q QueuedExample) Run() *StepFailure { return q.run() }

// CollectExamples reports every diagnostic in plan, then returns one
// QueuedExample per planned example, in document order (each run is lazy).
func CollectExamples(plan ExecutionPlan, ports ExecutePorts) []QueuedExample {
	if ports.Reporter != nil {
		for _, d := range plan.Diagnostics {
			ports.Reporter(d)
		}
	}
	queue := make([]QueuedExample, len(plan.Examples))
	for i := range plan.Examples {
		idx := i
		ex := plan.Examples[i]
		queue[i] = QueuedExample{
			Name: ex.Name,
			run:  func() *StepFailure { return runExample(plan, ex, idx, ports) },
		}
	}
	return queue
}

// ExecutePlan runs every example in plan, in order, stopping at the first failure.
func ExecutePlan(plan ExecutionPlan, ports ExecutePorts) *StepFailure {
	for _, q := range CollectExamples(plan, ports) {
		if f := q.Run(); f != nil {
			return f
		}
	}
	return nil
}

func runExample(plan ExecutionPlan, ex PlannedExample, exampleIndex int, ports ExecutePorts) *StepFailure {
	path := plan.Doc.Path
	steps := ex.Steps

	var states ExampleStates = contextStates{ports}
	if ports.States != nil {
		states = ports.States()
	}
	stateByFile := map[string]any{}
	// The step files whose state was created, in order — including one whose
	// factory failed, which may still have acquired something.
	var created []string
	var lastReturn *Value
	var thrown *StepFailure

	for i := range steps {
		step := steps[i]
		file := step.StepDef.ExpressionSourceFile
		state := stateByFile[file]
		if !slices.Contains(created, file) {
			created = append(created, file)
			// A factory that fails fails the step that needed its state.
			s, herr := createState(states, file)
			if herr != nil {
				failure := attachLocation(handlerStepError(*herr), step, path)
				observe(ports, StepObservation{ExampleIndex: exampleIndex, Ordinal: i + 1, Outcome: OutcomeFail, Error: &failure})
				thrown = &failure
				break
			}
			state = s
			stateByFile[file] = s
		}

		// A trailing data table / doc string is the last handler argument.
		callArgs := append([]Value{}, step.Args...)
		if step.DataTable != nil {
			callArgs = append(callArgs, tableRows(*step.DataTable))
		} else if step.DocString != nil {
			callArgs = append(callArgs, StrValue(step.DocString.Body))
		}

		var stepError *StepError
		// The image block after the step (ADR 0023) is the handler's last
		// argument. A target that is no file in the project fails the step.
		var image *ImageReference
		if step.Image != nil {
			reference, err := imageReference(*step.Image, ports.ResolveImage)
			if err != nil {
				failure := attachLocation(*err, step, path)
				observe(ports, StepObservation{ExampleIndex: exampleIndex, Ordinal: i + 1, Outcome: OutcomeFail, Error: &failure})
				thrown = &failure
				break
			}
			image = &reference
			callArgs = append(callArgs, OpaqueValue(reference))
		}

		returned, herr := invokeResolve(step.StepDef.Handler, state, callArgs)
		if herr != nil {
			e := handlerStepError(*herr)
			stepError = &e
		} else {
			lastReturn = asValuePointer(returned)
			switch {
			case step.StepDef.Kind == nil:
				e := returnShapeError("unknown step kind: null")
				stepError = &e
			case *step.StepDef.Kind == Stimulus:
				// Full replacement: the return IS the next state. Returning
				// nothing (nil) leaves the state unchanged — it does not wipe
				// it, as in every other port (#171).
				//
				// A typed state (a struct) is held to its type by the compiler.
				// A Value state is not: a Null Value is nothing too (as null is
				// in TypeScript), a map is the next state — the Value-model
				// counterpart of Python's dict and Ruby's Hash — and anything
				// else is a contract violation (#172).
				v, isValue := returned.(Value)
				switch {
				case returned == nil, isValue && v.Kind == KindNull:
				case isValue && v.Kind != KindMap:
					e := returnShapeError(
						"a stimulus must return the complete next state, or nothing to leave it unchanged")
					stepError = &e
				default:
					stateByFile[file] = returned
				}
			case *step.StepDef.Kind == Sensor:
				// Header-bound rows are checked after the loop via RowChecks.
				if ex.RowChecks == nil {
					stepError = checkSensorReturn(step, asValuePointer(returned), image, path)
				}
			}
		}

		if stepError == nil {
			observe(ports, StepObservation{ExampleIndex: exampleIndex, Ordinal: i + 1, Outcome: OutcomePass})
		} else {
			failure := attachLocation(*stepError, step, path)
			observe(ports, StepObservation{ExampleIndex: exampleIndex, Ordinal: i + 1, Outcome: OutcomeFail, Error: &failure})
			thrown = &failure
			break
		}
	}

	// Header-bound row checks (deferred to after the loop).
	if thrown == nil && ex.RowChecks != nil && len(ex.RowChecks) > 0 {
		bad, shapeErr := compareRow(lastReturn, ex.RowChecks)
		// Like a slotted sensor, a header-bound row step must answer the row it is
		// bound to: no return means nothing was compared.
		if lastReturn == nil || shapeErr != nil || len(bad) > 0 {
			lastStep := steps[len(steps)-1]
			err := cellMismatchError(bad)
			if lastReturn == nil {
				err = returnShapeError("a header-bound row step must return a row object with one value per bound cell, got nothing")
			} else if shapeErr != nil {
				err = *shapeErr
			}
			failure := attachLocation(err, lastStep, path)
			observe(ports, StepObservation{ExampleIndex: exampleIndex, Ordinal: len(steps), Outcome: OutcomeFail, Error: &failure})
			thrown = &failure
		}
	}

	// The example's verdict, decided before release: what it will report.
	failure := verdict(ex, thrown, path)

	// Release every state that was created, last first (ADR 0021). One release
	// that fails does not stop the others.
	var releaseErrors []error
	for i := len(created) - 1; i >= 0; i-- {
		file := created[i]
		releaseErrors = append(releaseErrors, releaseState(states, file, stateByFile[file], failure)...)
	}
	if len(releaseErrors) == 0 {
		return failure
	}
	if failure != nil {
		withReleases := *failure
		withReleases.ReleaseErrors = releaseErrors
		return &withReleases
	}
	return &StepFailure{
		Error:         StepError{Kind: SERelease, Released: releaseErrors},
		ReleaseErrors: releaseErrors,
	}
}

// verdict is what the example reports, before its states are released: the
// step failure, inverted by an error fence.
func verdict(ex PlannedExample, thrown *StepFailure, path string) *StepFailure {
	steps := ex.Steps
	if ex.ExpectedOutcome != nil && *ex.ExpectedOutcome == "fail" {
		if thrown == nil {
			if len(steps) > 0 {
				f := attachLocation(StepError{Kind: SEUnexpectedPass}, steps[len(steps)-1], path)
				return &f
			}
			f := bareFailure(StepError{Kind: SEUnexpectedPass})
			return &f
		}
		if ex.ExpectedErrorMessage != nil {
			if !strings.Contains(thrown.Error.Message(), *ex.ExpectedErrorMessage) {
				return thrown
			}
		}
		return nil
	}
	return thrown
}

// createState calls the Create port, turning a returned error — or a panic —
// into the HandlerError that fails the step needing the state.
func createState(states ExampleStates, file string) (state any, herr *HandlerError) {
	defer func() {
		if r := recover(); r != nil {
			state = nil
			herr = handlerErrorFromPanic(r)
		}
	}()
	s, err := states.Create(file)
	if err != nil {
		return nil, NewHandlerError(err.Error())
	}
	return s, nil
}

// releaseState calls the Release port; a panic is one more release error.
func releaseState(states ExampleStates, file string, state any, failure *StepFailure) (errs []error) {
	defer func() {
		if r := recover(); r != nil {
			errs = append(errs, PanicError(r))
		}
	}()
	return states.Release(file, state, failure)
}

// PanicError is a recovered panic value as an error: the value itself when it
// is one, its printed form otherwise.
func PanicError(r any) error {
	if err, ok := r.(error); ok {
		return err
	}
	return fmt.Errorf("%v", r)
}

func createContext(ports ExecutePorts, file string) any {
	if ports.CreateContext != nil {
		return ports.CreateContext(file)
	}
	return nil
}

// asValuePointer reads a handler result as a comparable Value. A stimulus's
// next state may be any Go value and is never read this way; a sensor's result
// is always a *Value (the facade boxes it), and nil means "no assertion".
func asValuePointer(result any) *Value {
	switch v := result.(type) {
	case nil:
		return nil
	case *Value:
		return v
	case Value:
		return &v
	}
	return nil
}

func observe(ports ExecutePorts, observation StepObservation) {
	if ports.Observer != nil {
		ports.Observer(observation)
	}
}

func tableRows(table Table) Value {
	row := func(cells []string) Value {
		vs := make([]Value, len(cells))
		for i, c := range cells {
			vs[i] = StrValue(c)
		}
		return ListOf(vs)
	}
	rows := []Value{row(table.Header.Cells)}
	for _, r := range table.Rows {
		rows = append(rows, row(r.Cells))
	}
	return ListOf(rows)
}

func attachLocation(error StepError, step PlannedStep, oathPath string) StepFailure {
	a := anchor(error, step.MatchSpan)
	// A step a reference block spliced in (ADR 0016) has spans in the document
	// it was WRITTEN in, so the location must name that file — otherwise a
	// renderer points at the running oath's line N, which is some other
	// sentence entirely.
	path := oathPath
	if step.DocPath != "" {
		path = step.DocPath
	}
	return StepFailure{
		Error: error,
		Location: &FailureLocation{
			Label:  truncateLabel(step.Text),
			Path:   path,
			Line:   a.StartLine,
			Anchor: AnchorRange{From: a.StartOffset, To: a.EndOffset},
		},
	}
}

func truncateLabel(text string) string {
	if utf16Len(text) > 60 {
		runes := []rune(text)
		if len(runes) > 60 {
			runes = runes[:60]
		}
		return string(runes) + "…"
	}
	return text
}

func checkSensorReturn(step PlannedStep, returned *Value, image *ImageReference, oathPath string) *StepError {
	extraCount := 0
	if step.DataTable != nil || step.DocString != nil || image != nil {
		extraCount = 1
	}
	slotCount := len(step.Args) + extraCount
	if slotCount == 0 {
		// Nothing to compare against: returning nothing is the pass, a value is a mistake.
		if returned == nil {
			return nil
		}
		e := returnShapeError("this sensor has no parameters, data table or doc string — nothing to compare a return value against (throw to fail, return nothing to pass)")
		return &e
	}
	// With one or more slots the return is REQUIRED: returning nothing used to
	// skip the comparison silently, so a typo turned an assertion into a no-op.
	if returned == nil {
		e := returnShapeError(fmt.Sprintf("a sensor with %d slot(s) must return one value per slot, got nothing", slotCount))
		return &e
	}
	var slots []Value
	if slotCount == 1 {
		// The return IS the single slot's value, never read as a positional list.
		slots = []Value{*returned}
	} else {
		if returned.Kind != KindList {
			e := returnShapeError(fmt.Sprintf("a sensor with %d slots must return a List of %d values, got %s", slotCount, slotCount, returned.TypeName()))
			return &e
		}
		if len(returned.List) != slotCount {
			e := returnShapeError(fmt.Sprintf("sensor return must have %d element(s), got %d", slotCount, len(returned.List)))
			return &e
		}
		slots = returned.List
	}

	argCount := len(step.Args)
	if argCount > 0 {
		// ParamTexts were sliced at plan time from the document the step was
		// written in — which, for a step spliced in by a reference block, is
		// not plan.Doc.
		bad := compareParamsWithFormats(slots[0:argCount], step.Args, step.ParamSpans, step.ParamTexts, step.Formats)
		if len(bad) > 0 {
			e := cellMismatchError(bad)
			return &e
		}
	}

	if step.DataTable != nil {
		bad, err := compareTable(&slots[argCount], *step.DataTable)
		if err != nil {
			return err
		}
		if len(bad) > 0 {
			e := cellMismatchError(bad)
			return &e
		}
	} else if step.DocString != nil {
		diff, err := compareDocString(&slots[argCount], step.DocString.Body, step.DocString.BodySpan)
		if err != nil {
			return err
		}
		if diff != nil {
			e := cellMismatchError([]CellMismatch{*diff})
			return &e
		}
	} else if image != nil {
		return compareImage(slots[argCount], *image, *step.Image, oathPath)
	}
	return nil
}

// compareImage hands the image the oath points at, and what the sensor
// returned for it, to the project's comparator. Varar compares no images
// itself. A comparator that returns an error, or panics, fails the step as a
// handler does.
func compareImage(returned Value, image ImageReference, planned PlannedImage, oathPath string) (stepError *StepError) {
	if planned.Comparator == nil {
		e := comparatorError(fmt.Sprintf(
			"no comparator is registered for %s (%s): Varar compares no images itself, so the project registers one",
			image.MediaType, image.Target))
		return &e
	}
	defer func() {
		if r := recover(); r != nil {
			e := handlerStepError(*handlerErrorFromPanic(r))
			stepError = &e
		}
	}()
	// The sensor's return, untouched: a Go value the facade wrapped, or the
	// Value a raw handler returned.
	var value any = returned
	if returned.Kind == KindOpaque {
		value = returned.Any
	}
	answer, err := planned.Comparator.Compare(image, value)
	if err != nil {
		e := handlerStepError(HandlerError{Message: err.Error()})
		return &e
	}
	if answer == nil {
		return nil
	}
	e := cellMismatchError([]CellMismatch{imageMismatch(*answer, image, planned.Path, planned.Span, oathPath)})
	return &e
}

// imageReference is the image as a comparator (or a stimulus) gets it. An
// image block's target is a file beside varar.config.json or below it, with an
// extension that says what it is; anything else fails the step.
func imageReference(image PlannedImage, resolve func(string) string) (ImageReference, *StepError) {
	if !image.HasPath {
		name := image.Target[strings.LastIndex(image.Target, "/")+1:]
		if name == "" {
			name = "welcome.png"
		}
		e := comparatorError(fmt.Sprintf(
			"%s is not a file beside the oath: an image block's target must be a relative path, such as ./images/%s",
			image.Target, name))
		return ImageReference{}, &e
	}
	if image.Path == ".." || strings.HasPrefix(image.Path, "../") {
		e := comparatorError(image.Target + " is outside the project: an image block's target must be a file beside varar.config.json or below it")
		return ImageReference{}, &e
	}
	if image.MediaType == "" {
		e := comparatorError("cannot tell the media type of " + image.Target + " from its extension")
		return ImageReference{}, &e
	}
	path := image.Path
	if resolve != nil {
		path = resolve(path)
	}
	reference := ImageReference{Target: image.Target, Path: path, MediaType: image.MediaType, Alt: image.Alt}
	if image.Title != nil {
		reference.Title = *image.Title
	}
	return reference, nil
}

// invokeResolve invokes the handler, normalising a returned error — and
// recovering a panic (the assertion-style failure channel) — into a
// HandlerError. Returns (returned, nil) on success where returned is nil for
// "no value", or (nil, err) on failure.
func invokeResolve(handler Handler, state any, args []Value) (returned any, herr *HandlerError) {
	defer func() {
		if r := recover(); r != nil {
			returned = nil
			herr = handlerErrorFromPanic(r)
		}
	}()
	v, err := handler.call(state, args)
	if err != nil {
		return nil, NewHandlerError(err.Error())
	}
	return v, nil
}

func handlerErrorFromPanic(r any) *HandlerError {
	switch v := r.(type) {
	case *HandlerError:
		return v
	case error:
		return NewHandlerError(v.Error())
	case string:
		return NewHandlerError(v)
	default:
		return NewHandlerError(fmt.Sprintf("%v", r))
	}
}
