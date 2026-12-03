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

func emptyReg() core.Registry { return core.CreateRegistry() }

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
	root := setup(t)
	// First, a clean run with the step records the baseline.
	if _, err := gotest.Collect(root, withStep, nullContext, false); err != nil {
		t.Fatal(err)
	}
	// Now the step is gone: the paragraph matches nothing → drift.
	cases, err := gotest.Collect(root, emptyReg, nullContext, false)
	if err != nil {
		t.Fatal(err)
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
	root := setup(t)
	if _, err := gotest.Collect(root, withStep, nullContext, false); err != nil {
		t.Fatal(err)
	}
	cases, err := gotest.Collect(root, emptyReg, nullContext, true)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		if c.DriftMessage != "" {
			t.Errorf("update mode should accept drift, got %s", c.DriftMessage)
		}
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
