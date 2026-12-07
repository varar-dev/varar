// Registry / plan / trace conformance gates — the three stages deferred from
// core (which gates only var-doc). For every bundle in the shared corpus,
// load its Go step fixture, build the registry, and assert the
// registry/plan/trace artifacts byte-for-byte against the committed goldens.
//
// Fixtures live alongside every other language's *.steps.* in
// conformance/bundles/<n>/<stem>.steps.go, symlinked into ../conformance/bNN
// (each its own `package fixture`), and dispatched by bundle name below. A
// bundle with several step files symlinks them all into the one bNN package,
// each exporting its own Register<Stem> func and state (see registerB29).
package conformance_test

import (
	"os"
	"path/filepath"
	"sort"
	"testing"

	"github.com/varar-dev/varar/go/core"
	"github.com/varar-dev/varar/go/varar"

	b01 "github.com/varar-dev/varar/go/conformance/b01"
	b02 "github.com/varar-dev/varar/go/conformance/b02"
	b03 "github.com/varar-dev/varar/go/conformance/b03"
	b04 "github.com/varar-dev/varar/go/conformance/b04"
	b05 "github.com/varar-dev/varar/go/conformance/b05"
	b06 "github.com/varar-dev/varar/go/conformance/b06"
	b07 "github.com/varar-dev/varar/go/conformance/b07"
	b08 "github.com/varar-dev/varar/go/conformance/b08"
	b09 "github.com/varar-dev/varar/go/conformance/b09"
	b10 "github.com/varar-dev/varar/go/conformance/b10"
	b11 "github.com/varar-dev/varar/go/conformance/b11"
	b12 "github.com/varar-dev/varar/go/conformance/b12"
	b13 "github.com/varar-dev/varar/go/conformance/b13"
	b14 "github.com/varar-dev/varar/go/conformance/b14"
	b15 "github.com/varar-dev/varar/go/conformance/b15"
	b16 "github.com/varar-dev/varar/go/conformance/b16"
	b17 "github.com/varar-dev/varar/go/conformance/b17"
	b18 "github.com/varar-dev/varar/go/conformance/b18"
	b19 "github.com/varar-dev/varar/go/conformance/b19"
	b20 "github.com/varar-dev/varar/go/conformance/b20"
	b21 "github.com/varar-dev/varar/go/conformance/b21"
	b22 "github.com/varar-dev/varar/go/conformance/b22"
	b23 "github.com/varar-dev/varar/go/conformance/b23"
	b24 "github.com/varar-dev/varar/go/conformance/b24"
	b25 "github.com/varar-dev/varar/go/conformance/b25"
	b26 "github.com/varar-dev/varar/go/conformance/b26"
	b27 "github.com/varar-dev/varar/go/conformance/b27"
	b28 "github.com/varar-dev/varar/go/conformance/b28"
	b29 "github.com/varar-dev/varar/go/conformance/b29"
	b30 "github.com/varar-dev/varar/go/conformance/b30"
)

type fixture struct {
	register func(*varar.Steps[varar.Value])
	// state yields the fresh state of the step file asking (its source path).
	state func(stepFile string) any
}

var fixtures = map[string]fixture{
	"01-roman-numerals":             {b01.Register, oneState(b01.State)},
	"02-context-isolation":          {b02.Register, oneState(b02.State)},
	"03-expected-failure":           {b03.Register, oneState(b03.State)},
	"04-tables-and-docstrings":      {b04.Register, oneState(b04.State)},
	"05-ambiguous-match":            {b05.Register, oneState(b05.State)},
	"06-doc-string-mismatch":        {b06.Register, oneState(b06.State)},
	"07-row-check-mismatch":         {b07.Register, oneState(b07.State)},
	"08-string-capture":             {b08.Register, oneState(b08.State)},
	"09-expected-message-mismatch":  {b09.Register, oneState(b09.State)},
	"10-error-fence-without-step":   {b10.Register, oneState(b10.State)},
	"11-emoji-offsets":              {b11.Register, oneState(b11.State)},
	"12-combining-marks":            {b12.Register, oneState(b12.State)},
	"13-custom-parameter-type":      {b13.Register, oneState(b13.State)},
	"14-stateless-steps":            {b14.Register, oneState(b14.State)},
	"15-custom-parameter-format":    {b15.Register, oneState(b15.State)},
	"16-stimulus-state-replacement": {b16.Register, oneState(b16.State)},
	"17-unexpected-pass":            {b17.Register, oneState(b17.State)},
	"18-multi-table-example":        {b18.Register, oneState(b18.State)},
	"19-emphasis-parameter":         {b19.Register, oneState(b19.State)},
	"20-reference-splice":           {b20.Register, oneState(b20.State)},
	"25-reference-param-mismatch":   {b25.Register, oneState(b25.State)},
	"21-reference-consumed":         {b21.Register, oneState(b21.State)},
	"23-reference-only-example":     {b23.Register, oneState(b23.State)},
	"22-reference-ambiguous-anchor": {b22.Register, oneState(b22.State)},
	"24-matching-boundaries":        {b24.Register, oneState(b24.State)},
	"26-partial-table-records":      {b26.Register, oneState(b26.State)},
	"27-stimulus-returns-nothing":   {b27.Register, oneState(b27.State)},
	"28-stimulus-returns-non-state": {b28.Register, oneState(b28.State)},
	"29-shared-parameter-type":      {registerB29, stateB29},
	"30-float-parameter":            {b30.Register, oneState(b30.State)},
}

// oneState adapts a single-step-file bundle's State func: whichever step file
// asks, the answer is that one file's fresh state.
func oneState(state func() varar.Value) func(string) any {
	return func(string) any { return state() }
}

// Bundle 29 has two step files, each with its own state type: flights USES
// {airport}, places DECLARES it. Go compiles step files in rather than
// discovering them, so the order every port loads a bundle's step files in —
// file-name order, flights before places — is spelled out here. Rebind gives
// each file a builder of its own state type over the one set of registrations,
// which is what lets the type declared in places resolve in flights.
func registerB29(s *varar.Steps[varar.Value]) {
	b29.RegisterFlights(varar.Rebind[b29.Flights](s))
	b29.RegisterPlaces(varar.Rebind[b29.Places](s))
}

// stateB29 picks the fresh state by the step file that asks for it.
func stateB29(stepFile string) any {
	switch filepath.Base(stepFile) {
	case "flights.steps.go":
		return b29.FlightsState()
	case "places.steps.go":
		return b29.PlacesState()
	}
	panic("bundle 29: no state for step file " + stepFile)
}

func bundlesDir() string { return filepath.Join("..", "..", "conformance", "bundles") }

func bundleNames(t *testing.T) []string {
	t.Helper()
	entries, err := os.ReadDir(bundlesDir())
	if err != nil {
		t.Fatalf("read bundles: %v", err)
	}
	var names []string
	for _, e := range entries {
		if e.IsDir() {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	return names
}

func golden(t *testing.T, name, artifact string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(bundlesDir(), name, "golden", artifact))
	if err != nil {
		t.Fatalf("read golden %s/%s: %v", name, artifact, err)
	}
	return string(b)
}

func registryFor(t *testing.T, name string) core.Registry {
	t.Helper()
	f, ok := fixtures[name]
	if !ok {
		t.Fatalf("no Go step fixture for bundle %s", name)
	}
	s := varar.NewSteps[varar.Value]()
	f.register(s)
	return s.Registry()
}

func sourceOf(t *testing.T, name string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(bundlesDir(), name, "example.md"))
	if err != nil {
		t.Fatalf("read example.md %s: %v", name, err)
	}
	return string(b)
}

func TestRegistryMatchesGolden(t *testing.T) {
	for _, name := range bundleNames(t) {
		t.Run(name, func(t *testing.T) {
			reg := registryFor(t, name)
			assertMatchesGolden(t, name, "registry.json", core.ToRegistryArtifact(reg), golden(t, name, "registry.json"))
		})
	}
}

func TestPlanMatchesGolden(t *testing.T) {
	for _, name := range bundleNames(t) {
		t.Run(name, func(t *testing.T) {
			reg := registryFor(t, name)
			doc, workspace := bundleDocs(t, name)
			plan := core.Plan(doc, reg, workspace)
			assertMatchesGolden(t, name, "plan.json", core.ToPlanArtifact(plan), golden(t, name, "plan.json"))
		})
	}
}

func TestTraceMatchesGolden(t *testing.T) {
	for _, name := range bundleNames(t) {
		t.Run(name, func(t *testing.T) {
			f := fixtures[name]
			s := varar.NewSteps[varar.Value]()
			f.register(s)
			doc, workspace := bundleDocs(t, name)
			artifacts := core.RunConformancePerStepFile(doc, s.Registry(), f.state, workspace)
			assertMatchesGolden(t, name, "trace.json", artifacts.Trace, golden(t, name, "trace.json"))
		})
	}
}

// assertMatchesGolden compares an artifact with a golden by CONTENT — see the
// note on the same helper in core's doc gate.
func assertMatchesGolden(t *testing.T, bundle, artifactName string, actual core.Value, goldenText string) {
	t.Helper()
	want, err := core.ParseJSONValue(goldenText)
	if err != nil {
		t.Fatalf("%s/%s is not valid JSON: %v", bundle, artifactName, err)
	}
	if !core.ValueEqual(actual, want) {
		t.Errorf("%s mismatch for %s\n--- got ---\n%#v\n--- want ---\n%#v", artifactName, bundle, actual, want)
	}
}

// bundleDocs returns a bundle's example.md plus the workspace of every other
// `.md` beside it — the oaths a bundle that exercises reference blocks (ADR
// 0016) links to. They are parsed under their bare file names, so `./shared.md`
// resolves the same way in every port.
func bundleDocs(t *testing.T, name string) (core.Doc, core.OathWorkspace) {
	t.Helper()
	paths, err := filepath.Glob(filepath.Join(bundlesDir(), name, "*.md"))
	if err != nil {
		t.Fatalf("glob %s: %v", name, err)
	}
	sort.Strings(paths)
	docs := make([]core.Doc, 0, len(paths))
	var doc core.Doc
	for _, path := range paths {
		b, readErr := os.ReadFile(path)
		if readErr != nil {
			t.Fatalf("read %s: %v", path, readErr)
		}
		parsed := core.Parse(filepath.Base(path), string(b))
		docs = append(docs, parsed)
		if filepath.Base(path) == "example.md" {
			doc = parsed
		}
	}
	return doc, core.BuildWorkspace(docs)
}
