package varar

import (
	"fmt"
	"runtime"
	"strings"
	"testing"

	"github.com/varar-dev/varar/go/core"
)

// nextLine is "<this file>:<the line after the call>" — the source location a
// registration made on the following line is expected to report.
func nextLine() string {
	_, file, line, _ := runtime.Caller(1)
	return fmt.Sprintf("%s:%d", file, line+1)
}

// Parameter types live in one registry for the whole project. These stand in
// for step files: each is a register func, as an author would write one.

type flightState struct{ Dest string }

func registerFlightsUsingAirport(s *Steps[flightState]) {
	s.Stimulus("I fly to {airport}", func(state flightState, dest string) (flightState, error) {
		return flightState{Dest: dest}, nil
	})
	s.Sensor("The destination code is {word}.", func(state flightState, code string) (string, error) {
		return state.Dest, nil
	})
}

func declareAirport[C any](s *Steps[C]) {
	s.Param("airport", "[A-Z]{3}", func(g []string) string { return strings.ToLower(g[0]) })
}

func mustFail(t *testing.T, err error, kind core.RegistryErrorKind, wants ...string) {
	t.Helper()
	if err == nil {
		t.Fatal("expected Build to fail")
	}
	re, ok := err.(*core.RegistryError)
	if !ok || re.Kind != kind {
		t.Fatalf("expected a RegistryError of kind %d, got %#v", kind, err)
	}
	for _, want := range wants {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q should mention %q", err.Error(), want)
		}
	}
}

// A type declared by a file registered LATER is usable by a step registered
// earlier — and its parse function is the one that runs for that step.
func TestParameterTypeDeclaredAfterTheStepThatUsesIt(t *testing.T) {
	s := NewSteps[flightState]()
	registerFlightsUsingAirport(s)
	declareAirport(s)

	registry, err := s.Build()
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	if n := len(registry.Steps); n != 2 {
		t.Fatalf("registered %d steps, want 2", n)
	}
	plan := core.Plan(core.Parse("t.md", "I fly to OSL. The destination code is osl."), registry, core.EmptyWorkspace())
	if failure := core.ExecutePlan(plan, core.ExecutePorts{}); failure != nil {
		t.Errorf("expected the lowercasing parse to apply: %s", failure.Error.Message())
	}
}

// The same holds across step files with different state types: Rebind is the
// same pending registrations seen with another C.
func TestParameterTypeSharedAcrossStateTypes(t *testing.T) {
	type places struct{ CheckedInAt string }
	s := NewSteps[flightState]()
	registerFlightsUsingAirport(s)
	declareAirport(Rebind[places](s))

	if _, err := s.Build(); err != nil {
		t.Fatalf("Build: %v", err)
	}
}

// Declaring the same name twice — in any step files — is an error naming both
// declarations.
func TestDuplicateParameterTypeFails(t *testing.T) {
	s := NewSteps[flightState]()
	first := nextLine()
	s.Param("airport", "[A-Z]{3}", func(g []string) string { return g[0] })
	second := nextLine()
	s.Param("airport", "[a-z]{4}", func(g []string) string { return g[0] })

	_, err := s.Build()
	mustFail(t, err, core.ErrDuplicateParameterType,
		"duplicate parameter type {airport} at "+first+" and "+second+
			": a parameter type is declared once for the whole project")

	defer func() {
		if recover() == nil {
			t.Error("Registry() should panic on the same error")
		}
	}()
	s.Registry()
}

// A custom type may not take a built-in's name either.
func TestParameterTypeNamedAfterABuiltinFails(t *testing.T) {
	s := NewSteps[flightState]()
	at := nextLine()
	s.Param("int", `\d+`, func(g []string) string { return g[0] })
	_, err := s.Build()
	mustFail(t, err, core.ErrDuplicateParameterType,
		"parameter type {int} at "+at+" redeclares a built-in parameter type")
}

// A name nobody declares fails when the registry is built, naming the type,
// the step, and where the step was registered.
func TestUndeclaredParameterTypeFails(t *testing.T) {
	s := NewSteps[flightState]()
	at := nextLine()
	s.Stimulus("I fly to {airport}", func(state flightState, dest string) (flightState, error) { return state, nil })

	_, err := s.Build()
	mustFail(t, err, core.ErrExpression,
		`Undefined parameter type {airport} in step "I fly to {airport}" at `+at+": no step file declares it")
}

// A duplicate step expression is still an error, now reported at build.
func TestDuplicateStepFailsAtBuild(t *testing.T) {
	s := NewSteps[flightState]()
	s.Sensor("it works", func(state flightState) error { return nil })
	s.Sensor("it works", func(state flightState) error { return nil })
	_, err := s.Build()
	mustFail(t, err, core.ErrDuplicateStep, `"it works"`)
}
