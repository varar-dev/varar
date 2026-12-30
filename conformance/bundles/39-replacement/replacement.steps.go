// Go sibling of replacement.steps.ts (bundle 39-replacement).
//
// Every sensor returns the WRONG value on purpose. The golden pins each
// mismatched cell's `replacement` (ADR 0024): the exact text that would make
// the cell pass, or its absence when the core cannot write one.
package fixture

import "github.com/varar-dev/varar/go/varar"

func Register(s *varar.Steps[varar.Value]) {
	s.Param("mark", `[A-Z]\d`, func(g []string) varar.Value { return varar.StrValue(g[0]) }, nil)

	s.Sensor("The shelf holds {int} books", func(state varar.Value, books int) (int, error) {
		return 6, nil
	})

	s.Sensor("The title is {string}", func(state varar.Value, title string) (string, error) {
		return "Dune's end", nil
	})
	s.Sensor("The author is {string}", func(state varar.Value, author string) (string, error) {
		return `the "other" Herbert`, nil
	})
	s.Sensor("The motto is {string}", func(state varar.Value, motto string) (string, error) {
		return `"Fear" isn't it`, nil
	})

	s.Sensor("Books of the genre {word} are here", func(state varar.Value, genre string) (string, error) {
		return "science", nil
	})

	// {mark} has no format, so its text is only a rendering.
	s.Sensor("The shelf mark is {mark}", func(state varar.Value, args []varar.Value) (*varar.Value, error) {
		return varar.Ptr(varar.StrValue("B2")), nil
	})

	s.Sensor("The blurb reads:", func(state varar.Value, blurb string) (string, error) {
		return "A girl and a sea.\n", nil
	})
	s.Sensor("The dedication reads:", func(state varar.Value, dedication string) (string, error) {
		return "For the planners.", nil
	})

	// The first row's note would end the cell; the second row's is fine.
	s.Sensor("The catalogue lists:", func(state varar.Value, rows [][]string) ([][]string, error) {
		return [][]string{
			{"Dune", "first | of six"},
			{"Emma", "a classic"},
		}, nil
	})
}

func State() varar.Value {
	return varar.NullValue
}
