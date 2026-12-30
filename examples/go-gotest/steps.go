// Package example is a standalone Varar sample: it runs the Markdown oaths in
// varar/ as `go test` tests via the gotest adapter. The domain files
// (yahtzee.go, roman.go, library.go, pharmacy.go, bar_chart.go) are the code under test; the *.steps.go
// files hold the step definitions, one per oath, each named after it.
package example

import (
	"github.com/varar-dev/varar/go/core"
	"github.com/varar-dev/varar/go/varar"
)

// BuildRegistry threads one Steps builder through every oath's register func —
// the injected-builder model (Go has no import-for-side-effect story), with
// full-replacement Value state.
func BuildRegistry() core.Registry {
	s := varar.NewSteps[Ctx]()
	registerHelloVar(s)
	registerDeepThought(s)
	registerTablesAndDocstrings(s)
	registerYahtzee(s)
	registerRomanNumerals(s)
	registerLibrary(s)
	registerReturns(s)
	registerBarChart(s)
	registerSvgComparator(s)
	return s.Registry()
}

// Context is the fresh initial state per step file — the Go analogue of the
// factory TypeScript passes to steps(). varcore keys state per step file, so
// oaths never see each other's.
func Context(file string) any {
	return Ctx{Fee: GBP(0), Pharmacy: NewPharmacy()}
}
