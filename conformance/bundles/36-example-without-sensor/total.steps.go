// Go sibling of total.steps.ts (bundle 36-example-without-sensor).
//
// A stimulus, an inline sensor and a header-bound sensor: the oath's examples
// differ in which of them they use.
package fixture

import (
	"fmt"
	"strconv"

	"github.com/varar-dev/varar/go/varar"
)

func totalOf(state varar.Value) int {
	if m, ok := state.AsMap(); ok {
		if t, ok := m["total"]; ok {
			if n, ok := t.AsInt(); ok {
				return int(n)
			}
		}
	}
	return 0
}

func withTotal(total int) varar.Value {
	return varar.MapValue(map[string]varar.Value{"total": varar.IntValue(int64(total))})
}

func Register(s *varar.Steps[varar.Value]) {
	s.Stimulus("I add {int}", func(state varar.Value, n int) (varar.Value, error) {
		if n >= 1000 {
			return varar.Value{}, fmt.Errorf("%d is too much", n)
		}
		return withTotal(totalOf(state) + n), nil
	})
	s.Sensor("The total is {int}", func(state varar.Value, expected int) (int, error) {
		return totalOf(state), nil
	})
	s.Sensor("I add amount and expect total", func(state varar.Value, row map[string]string) (map[string]string, error) {
		amount, err := strconv.Atoi(row["amount"])
		if err != nil {
			return nil, err
		}
		return map[string]string{
			"amount": row["amount"],
			"total":  strconv.Itoa(totalOf(state) + amount),
		}, nil
	})
}

func State() varar.Value {
	return withTotal(0)
}
