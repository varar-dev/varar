// Package varar is the author facade over the core pipeline.
//
// Go uses the injected-builder author model (like Rust/Java/C#): a step file
// exposes a Register(*Steps) that adds its steps explicitly against a builder,
// rather than a module-scope accumulator. State evolution is full-replacement: a
// stimulus returns the whole next state. Source file/line are captured from the
// call site via runtime.Caller — the Go analogue of TS/Python reading them from
// the imported module — so authors never pass them.
package varar

import (
	"fmt"
	"runtime"

	"github.com/varar-dev/varar/go/core"
)

// Re-exported core types and constructors, so authors import only this package.
type (
	Value       = core.Value
	HandlerFunc = core.HandlerFunc
	Registry    = core.Registry
	ParseFn     = core.ParseFn
	FormatFn    = core.FormatFn
	StepKind    = core.StepKind
	// Image is the image block after a step (ADR 0023), as the step and the
	// project's comparator get it: the target as written, the file to read,
	// its media type, alt text and title.
	Image = core.ImageReference
	// ImageContent is an image a comparator hands back: its media type and
	// its bytes.
	ImageContent = core.ImageContent
	// ImageMismatch is a comparator's answer when two images differ: a summary
	// in words, the image the sensor returned, and optionally a picture of the
	// difference.
	ImageMismatch = core.ImageMismatch
	// Comparator answers nil when the two are the same image.
	Comparator = core.Comparator
)

// NullValue is the null value.
var NullValue = core.NullValue

// Value constructors.
var (
	BoolValue  = core.BoolValue
	IntValue   = core.IntValue
	FloatValue = core.FloatValue
	StrValue   = core.StrValue
	ListValue  = core.ListValue
	ListOf     = core.ListOf
	MapValue   = core.MapValue
	// OpaqueValue wraps any Go value, for a raw handler to return as what it
	// made for an image slot.
	OpaqueValue = core.OpaqueValue
)

// Ptr returns a pointer to v — how a handler returns its value, in the
// (*Value, error) shape: `return varar.Ptr(varar.IntValue(42)), nil`.
var Ptr = core.Ptr

// Step kinds.
const (
	StimulusKind = core.Stimulus
	SensorKind   = core.Sensor
)

// Steps is the ergonomic author API: a builder over core's registry, so step
// definitions read as s.Stimulus(expr, …) / s.Sensor(expr, …) — the call name
// IS the kind, matching every other port (and what the LSP/tree-sitter dialect
// extracts).
// Steps is the author API, parameterised by C — the type of the state threaded
// through this file's steps. Pick your own struct and handlers speak it
// directly, never varar.Value:
//
//	type Ctx struct{ Loans []Loan; Fee int }
//
//	func Register(s *varar.Steps[Ctx]) {
//	    s.Stimulus("borrowed {title}, due back on {date}",
//	        func(ctx Ctx, title string, due Date) (Ctx, error) { … })
//	}
//
// Use varar.Value as C for dynamic, schemaless state.
//
// Parameter types live in ONE registry for the whole project: a type declared
// with Param in any step file is usable by name in every other, whatever order
// the files register in. The builder only collects registrations; expressions
// are compiled once, when Registry (or Build) is called, against every
// parameter type declared by then. So thread one builder through every step
// file:
//
//	func BuildRegistry() core.Registry {
//	    s := varar.NewSteps[Ctx]()
//	    registerFlights(s) // uses {airport}
//	    registerPlaces(s)  // declares {airport}
//	    return s.Registry()
//	}
type Steps[C any] struct {
	pending *registrations
}

// registrations is what a builder has collected so far — data only, nothing
// compiled. It is shared (by pointer) between builders that Rebind made from
// one another, so step files with different state types still register into
// one project-wide registry.
type registrations struct {
	parameterTypes []core.ParameterTypeDefinition
	steps          []core.StepDefinition
	comparators    []core.ComparatorRegistration
}

// NewSteps is a builder over a fresh registry.
func NewSteps[C any]() *Steps[C] {
	return &Steps[C]{pending: &registrations{}}
}

// Rebind is the same builder seen with another state type: both register into
// the same project-wide registry, so a parameter type declared through either
// is usable by steps registered through the other, in any order.
//
//	s := varar.NewSteps[Flights]()
//	registerFlights(s)
//	registerPlaces(varar.Rebind[Places](s))
//	return s.Registry()
func Rebind[C, D any](s *Steps[D]) *Steps[C] {
	return &Steps[C]{pending: s.pending}
}

// addAt records a step with an explicitly supplied source location, so the
// exported wrappers can pass their own caller rather than reporting this file.
func (s *Steps[C]) addAt(expression string, handler HandlerFunc, kind core.StepKind, file string, line int) *Steps[C] {
	k := kind
	s.pending.steps = append(s.pending.steps, core.StepDefinition{
		Expression: expression,
		SourceFile: file,
		SourceLine: line,
		Handler:    core.NewHandler(handler),
		Kind:       &k,
	})
	return s
}

// Stimulus registers a stimulus: it drives the software and returns the whole
// next state.
//
// The handler's parameters may be plain Go values — the first is always the
// state, the rest are the step's slots — returning (Value, error):
//
//	s.Stimulus("I greet {string}",
//	    func(ctx Ctx, name string) (Ctx, error) { … })
//
// The raw form func(C, []Value) (any, error) is also accepted. The
// signature is validated at registration; the source file and line are captured
// from the call site. The expression is compiled later, when the registry is
// built, so it may name a parameter type declared after this call.
func (s *Steps[C]) Stimulus(expression string, handler any) *Steps[C] {
	_, file, line, _ := runtime.Caller(1)
	return s.addAt(expression, adapt[C](handler, core.Stimulus, expression), core.Stimulus, file, line)
}

// Sensor registers a sensor: the read-only assertion, whose return is compared
// against the document.
//
// The handler's parameters may be plain Go values — the first is always the
// state, the rest are the step's slots — returning one value per slot (each the
// same type as that slot) plus an error:
//
//	s.Sensor("The square of {int} is {int}.",
//	    func(ctx Ctx, n, square int) (int, int, error) { return n, n * n, nil })
//
// The raw form func(C, []Value) (any, error) is also accepted. The
// signature is validated at registration; the source file and line are captured
// from the call site. The expression is compiled later, when the registry is
// built, so it may name a parameter type declared after this call.
func (s *Steps[C]) Sensor(expression string, handler any) *Steps[C] {
	_, file, line, _ := runtime.Caller(1)
	return s.addAt(expression, adapt[C](handler, core.Sensor, expression), core.Sensor, file, line)
}

// Param declares a custom parameter type, in terms of your own Go type.
//
//	s.Param("date", `[A-Z][a-z]+ \d{1,2}, \d{4}`,
//	    func(g []string) Date { return ParseDate(g[0]) },
//	    func(d Date) (string, bool) { return FormatDate(d), true })
//
// parse must be a func([]string) T — it receives the type's regexp capture
// groups (or the whole match when it has none) and returns your T, which then
// arrives directly as the step's slot. format is optional — omit it, or pass a
// func(T) (string, bool) rendering a T back in the document's notation, used
// when a mismatch is reported. Both are validated at registration.
//
// A parameter type belongs to the whole project, not to the step file that
// declares it: every step registered through this builder (or one Rebind made
// from it) may name it, including steps registered before this call. Declaring
// the same name twice is an error, reported when the registry is built.
//
// format is variadic so it can be omitted, matching every other port (Java has
// 2/3/4-arg overloads, .NET and Kotlin use defaults). Passing an explicit nil
// still works.
func (s *Steps[C]) Param(name, regexp string, parse any, format ...any) *Steps[C] {
	if len(format) > 1 {
		panic(fmt.Sprintf("Param(%q): expected at most one format function, got %d", name, len(format)))
	}
	_, file, line, _ := runtime.Caller(1)
	coreParse, valueOf := adaptParse(name, parse)
	definition := core.ParameterTypeDefinition{
		Name: name, Regexp: regexp, Parse: coreParse, SourceFile: file, SourceLine: line,
	}
	if len(format) == 1 && format[0] != nil {
		definition.Format = adaptFormat(name, format[0], valueOf)
	}
	s.pending.parameterTypes = append(s.pending.parameterTypes, definition)
	return s
}

// Comparator registers compare as the project's comparator for mediaType —
// "image/png", or a whole type, "image/*" (ADR 0023).
//
// Varar compares no images itself. When an image follows a sensor in an oath,
// the comparator for the image's media type is called with the image the oath
// points at and whatever the sensor returned for it, untouched. It does all
// the reading, and answers nil when the two are the same image, or an
// ImageMismatch when they are not. An error fails the step.
//
// A media type has one comparator for the whole project, whichever step file
// registers it; the exact type wins over the whole type.
func (s *Steps[C]) Comparator(mediaType string, compare Comparator) *Steps[C] {
	_, file, line, _ := runtime.Caller(1)
	s.pending.comparators = append(s.pending.comparators, core.ComparatorRegistration{
		MediaType: mediaType, Compare: compare, SourceFile: file, SourceLine: line,
	})
	return s
}

// Build compiles everything registered so far into a registry: every parameter
// type first, then every step, so declaration order never matters. It reports
// a parameter type declared twice, a duplicate step expression, or an
// expression naming a parameter type nobody declared — each with the source
// location of the registration at fault. The builder is left as it was, so
// more can be registered and Build called again.
func (s *Steps[C]) Build() (core.Registry, error) {
	return core.BuildRegistry(s.pending.parameterTypes, s.pending.steps, s.pending.comparators)
}

// Registry is Build for the usual case, where a wiring error should stop the
// run: it panics with that error.
func (s *Steps[C]) Registry() core.Registry {
	registry, err := s.Build()
	if err != nil {
		panic(err)
	}
	return registry
}
