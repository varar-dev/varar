// Go sibling of nothing.steps.ts (bundle 27-stimulus-returns-nothing).
//
// The second stimulus uses the raw []Value form, whose nil *Value is Go's
// "nothing". The state it was handed must carry on to the sensor untouched, so
// "a" reads back 1. Storing the nothing as a Null state would read back 0 —
// which is what this bundle pins against (#171).
package fixture

import "github.com/varar-dev/varar/go/varar"

func fieldOf(state varar.Value, name string) int {
	if m, ok := state.AsMap(); ok {
		if v, ok := m[name]; ok {
			if n, ok := v.AsInt(); ok {
				return int(n)
			}
		}
	}
	return 0
}

func Register(s *varar.Steps[varar.Value]) {
	s.Stimulus("I set a to 1", func(state varar.Value) (varar.Value, error) {
		return varar.MapValue(map[string]varar.Value{"a": varar.IntValue(1)}), nil
	})
	s.Stimulus("I change nothing", func(state varar.Value, args []varar.Value) (*varar.Value, error) {
		return nil, nil
	})
	s.Sensor("Then a is {int}", func(state varar.Value, a int) (int, error) {
		return fieldOf(state, "a"), nil
	})
}

func State() varar.Value {
	return varar.MapValue(map[string]varar.Value{"a": varar.IntValue(0)})
}
