// Go sibling of number.steps.ts (bundle 28-stimulus-returns-non-state).
//
// With varar.Value as the state type, a stimulus returns the complete next
// state (a map Value), or nothing. A number is neither, and must fail the step
// with a ReturnShapeError rather than become the state the next step reads
// (#172).
package fixture

import "github.com/varar-dev/varar/go/varar"

func Register(s *varar.Steps[varar.Value]) {
	s.Stimulus("I return the number 42 as the state", func(state varar.Value) (varar.Value, error) {
		return varar.IntValue(42), nil
	})
}

func State() varar.Value {
	return varar.MapValue(map[string]varar.Value{"a": varar.IntValue(0)})
}
