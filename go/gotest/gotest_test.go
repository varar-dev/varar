package gotest_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/varar-dev/varar/go/core"
	"github.com/varar-dev/varar/go/gotest"
)

func withStep() core.Registry {
	k := core.Stimulus
	r, err := core.AddStep(core.CreateRegistry(), "I greet {string}", "s.go", 1,
		core.NewHandler(func(state any, args []core.Value) (any, error) { return nil, nil }), &k)
	if err != nil {
		panic(err)
	}
	return r
}

// waveOnly knows the fixture's second paragraph but not its first.
func waveOnly() core.Registry { return stepsReg("I wave") }

func greetAndWave() core.Registry { return stepsReg("I greet {string}", "I wave") }

func stepsReg(expressions ...string) core.Registry {
	k := core.Stimulus
	r := core.CreateRegistry()
	for i, expression := range expressions {
		next, err := core.AddStep(r, expression, "s.go", i+1,
			core.NewHandler(func(state any, args []core.Value) (any, error) { return nil, nil }), &k)
		if err != nil {
			panic(err)
		}
		r = next
	}
	return r
}

// setupTwo is setup with a second example, so that an oath whose first example
// drifts keeps a live one — an oath left with none is an error of its own (#220).
func setupTwo(t *testing.T) string {
	t.Helper()
	root := setup(t)
	os.WriteFile(filepath.Join(root, "oath.md"), []byte("I greet \"world\".\n\n---\n\nI wave."), 0o644)
	return root
}

func nullContext(string) any { return core.NullValue }

func setup(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	os.WriteFile(filepath.Join(root, "varar.config.json"), []byte(`{"docs":{"include":["*.md"]}}`), 0o644)
	os.WriteFile(filepath.Join(root, "oath.md"), []byte("I greet \"world\"."), 0o644)
	return root
}

func TestCollectEnumeratesOnePassingExample(t *testing.T) {
	root := setup(t)
	cases, err := gotest.Collect(root, withStep, nullContext, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(cases) != 1 {
		t.Fatalf("expected 1 case, got %d: %+v", len(cases), cases)
	}
	if cases[0].DriftMessage != "" {
		t.Errorf("unexpected drift: %s", cases[0].DriftMessage)
	}
	// A clean run writes the baseline.
	if _, err := os.Stat(filepath.Join(root, "varar.lock")); err != nil {
		t.Error("expected varar.lock to be written")
	}
}

func TestCollectReportsDriftWhenStepRemoved(t *testing.T) {
	root := setupTwo(t)
	// First, a clean run with both steps records the baseline.
	if _, err := gotest.Collect(root, greetAndWave, nullContext, false); err != nil {
		t.Fatal(err)
	}
	// Now the greeting step is gone: its paragraph matches nothing → drift. The
	// other example is still live, so drift is the only thing reported.
	cases, err := gotest.Collect(root, waveOnly, nullContext, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(cases) != 2 {
		t.Fatalf("expected the live example and the drift case, got %+v", cases)
	}
	if diags := diagnosticCases(cases); len(diags) != 0 {
		t.Errorf("unexpected diagnostic cases: %+v", diags)
	}
	var drift *gotest.Case
	for i := range cases {
		if cases[i].DriftMessage != "" {
			drift = &cases[i]
		}
	}
	if drift == nil {
		t.Fatalf("expected a drift case, got %+v", cases)
	}
	if !strings.Contains(drift.Name, "varar:drift:") {
		t.Errorf("drift case name: %s", drift.Name)
	}
}

func TestUpdateModeAcceptsDrift(t *testing.T) {
	root := setupTwo(t)
	if _, err := gotest.Collect(root, greetAndWave, nullContext, false); err != nil {
		t.Fatal(err)
	}
	cases, err := gotest.Collect(root, waveOnly, nullContext, true)
	if err != nil {
		t.Fatal(err)
	}
	// Only the example that still matches is left: no drift, no diagnostic.
	if len(cases) != 1 || cases[0].Name != "oath.md::I wave" {
		t.Fatalf("expected the one live example, got %+v", cases)
	}
	for _, c := range cases {
		if c.DriftMessage != "" {
			t.Errorf("update mode should accept drift, got %s", c.DriftMessage)
		}
	}
	lock, _ := os.ReadFile(filepath.Join(root, "varar.lock"))
	if strings.Contains(string(lock), "greet") || !strings.Contains(string(lock), "I wave") {
		t.Errorf("the baseline should hold only the live example, got %q", lock)
	}
}

// #220: an oath no sentence of which matches a step is not silently ignored —
// it fails with exactly one diagnostic case.
func TestAnOathWithoutExamplesIsAFailingDiagnosticCase(t *testing.T) {
	root := setup(t)
	os.WriteFile(filepath.Join(root, "oath.md"), []byte("# Notes\n\nJust some prose.\n"), 0o644)
	cases, err := gotest.Collect(root, withStep, nullContext, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(cases) != 1 {
		t.Fatalf("expected 1 case, got %+v", cases)
	}
	if cases[0].Name != "oath.md::varar:diagnostic:oath-without-examples" {
		t.Errorf("name: %s", cases[0].Name)
	}
	want := "oath.md:1:1: This oath has no example: no sentence in it matches a step. Write the steps, or leave the file out of the `docs` globs in varar.config.json."
	if cases[0].DiagnosticMessage != want {
		t.Errorf("message: %q", cases[0].DiagnosticMessage)
	}
}

func sensorReg(expression string) func() core.Registry {
	return func() core.Registry {
		k := core.Sensor
		r, err := core.AddStep(core.CreateRegistry(), expression, "s.go", 1,
			core.NewHandler(func(state any, args []core.Value) (any, error) { return nil, nil }), &k)
		if err != nil {
			panic(err)
		}
		return r
	}
}

// #120: when a run rewrites the baseline and a paragraph became an example, the
// adapter says so — without failing anything.
func TestANoticeIsPrintedWhenAParagraphBecameAnExample(t *testing.T) {
	root := t.TempDir()
	os.WriteFile(filepath.Join(root, "varar.config.json"), []byte(`{"docs":{"include":["*.md"]}}`), 0o644)
	os.WriteFile(filepath.Join(root, "oath.md"), []byte("A buyer pays once. When the payment is captured, each owner is due their share.\n\nMaya pays, and the payment should be captured.\n"), 0o644)

	var first strings.Builder
	if _, err := gotest.CollectTo(root, sensorReg("the payment should be captured"), nullContext, false, &first); err != nil {
		t.Fatal(err)
	}
	if first.Len() != 0 {
		t.Errorf("a first run reports nothing as new, got %q", first.String())
	}

	// The rename drifts the example, so only update mode rewrites the baseline —
	// and reports the intro paragraph that now matches.
	var second strings.Builder
	if _, err := gotest.CollectTo(root, sensorReg("the payment is captured"), nullContext, true, &second); err != nil {
		t.Fatal(err)
	}
	want := "varar: oath.md:1 became an example: \"A buyer pays once. When the payment is captured, each owner is due their share\" — if that sentence is explanation, reword it so it matches no step\n"
	if second.String() != want {
		t.Errorf("got %q, want %q", second.String(), want)
	}
}

func diagnosticCases(cases []gotest.Case) []gotest.Case {
	var out []gotest.Case
	for _, c := range cases {
		if c.DiagnosticMessage != "" {
			out = append(out, c)
		}
	}
	return out
}

func ambiguousReg() core.Registry {
	k := core.Stimulus
	noop := core.NewHandler(func(state any, args []core.Value) (any, error) { return nil, nil })
	r, err := core.AddStep(core.CreateRegistry(), "I greet {string}", "s.go", 1, noop, &k)
	if err != nil {
		panic(err)
	}
	r, err = core.AddStep(r, `I greet "world"`, "s.go", 2, noop, &k)
	if err != nil {
		panic(err)
	}
	return r
}

// ADR 0016: a plan diagnostic is an authoring mistake that fails the run — one
// failing case per diagnostic, even for an oath that plans to no example.
func TestADanglingReferenceIsAFailingDiagnosticCase(t *testing.T) {
	root := setup(t)
	os.WriteFile(filepath.Join(root, "dangling.md"), []byte("# Dangling\n\n[Nowhere](./nowhere.md)\n"), 0o644)
	cases, err := gotest.Collect(root, withStep, nullContext, false)
	if err != nil {
		t.Fatal(err)
	}
	diags := diagnosticCases(cases)
	if len(diags) != 1 {
		t.Fatalf("expected 1 diagnostic case, got %+v", diags)
	}
	if diags[0].Name != "dangling.md::varar:diagnostic:reference-not-found" {
		t.Errorf("name: %s", diags[0].Name)
	}
	want := "dangling.md:3:1: Reference to \"Nowhere\" points at \"nowhere.md\", which is not an oath in this workspace."
	if !strings.HasPrefix(diags[0].DiagnosticMessage, want) {
		t.Errorf("message: %q", diags[0].DiagnosticMessage)
	}
}

func TestAnAmbiguousStepIsAFailingDiagnosticCase(t *testing.T) {
	root := setup(t)
	cases, err := gotest.Collect(root, ambiguousReg, nullContext, true)
	if err != nil {
		t.Fatal(err)
	}
	diags := diagnosticCases(cases)
	if len(diags) != 1 {
		t.Fatalf("expected 1 diagnostic case, got %+v", diags)
	}
	if diags[0].Name != "oath.md::varar:diagnostic:ambiguous-match" {
		t.Errorf("name: %s", diags[0].Name)
	}
	if !strings.HasPrefix(diags[0].DiagnosticMessage, `oath.md:1:1: Ambiguous step: "I greet "world""`) {
		t.Errorf("message: %q", diags[0].DiagnosticMessage)
	}
}

func TestAnOathWithoutDiagnosticsHasNoDiagnosticCase(t *testing.T) {
	root := setup(t)
	cases, err := gotest.Collect(root, withStep, nullContext, false)
	if err != nil {
		t.Fatal(err)
	}
	if diags := diagnosticCases(cases); len(diags) != 0 {
		t.Errorf("unexpected diagnostic cases: %+v", diags)
	}
}

// #220: an example in which every step is a stimulus fails the run only when
// varar.config.json's `diagnostics` makes it an error.
func TestAnExampleWithoutASensorFailsTheRunOnlyAtLevelError(t *testing.T) {
	collect := func(diagnostics string) []gotest.Case {
		t.Helper()
		root := setup(t)
		os.WriteFile(filepath.Join(root, "varar.config.json"),
			[]byte(`{"docs":{"include":["*.md"]}`+diagnostics+`}`), 0o644)
		os.WriteFile(filepath.Join(root, "oath.md"), []byte("# Greeting\n\nI greet \"world\".\n"), 0o644)
		cases, err := gotest.Collect(root, withStep, nullContext, false)
		if err != nil {
			t.Fatal(err)
		}
		return cases
	}

	cases := collect(`,"diagnostics":{"example-without-sensor":"error"}`)
	diags := diagnosticCases(cases)
	if len(diags) != 1 {
		t.Fatalf("error: expected 1 diagnostic case, got %+v", cases)
	}
	if diags[0].Name != "oath.md::varar:diagnostic:example-without-sensor" {
		t.Errorf("name: %s", diags[0].Name)
	}
	want := "oath.md:3:1: This example has no sensor, so it checks nothing but that its steps don't throw. Write a sensor for the outcome it describes."
	if diags[0].DiagnosticMessage != want {
		t.Errorf("message: %q", diags[0].DiagnosticMessage)
	}

	// The default level, and `warn` spelled out, are warnings: the run has the
	// example alone, and nothing fails.
	for _, diagnostics := range []string{"", `,"diagnostics":{"example-without-sensor":"warn"}`, `,"diagnostics":{"example-without-sensor":"off"}`} {
		cases := collect(diagnostics)
		if len(cases) != 1 || cases[0].Name != "oath.md::Greeting" || cases[0].DiagnosticMessage != "" || cases[0].DriftMessage != "" {
			t.Errorf("%q: expected the one passing example, got %+v", diagnostics, cases)
		}
	}
}
