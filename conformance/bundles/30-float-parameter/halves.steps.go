// Go sibling of halves.steps.ts (bundle 30-float-parameter).
//
// The built-in {float}: a whole number, a negative fraction and an exponent all
// match it, and arrive as float64.
package fixture

import "github.com/varar-dev/varar/go/varar"

func Register(s *varar.Steps[varar.Value]) {
	s.Sensor("Half of {float} is {float}.",
		func(state varar.Value, x, half float64) (float64, float64, error) {
			return x, x / 2, nil
		})
}

func State() varar.Value {
	return varar.NullValue
}
