// Go sibling of coach.steps.ts (bundle 35-soft-line-breaks).
//
// A soft line break reads as a space: these steps match across wrapped lines,
// and a {string} that wraps captures its words joined by one space.
package fixture

import "github.com/varar-dev/varar/go/varar"

func coachOf(state varar.Value) string {
	if m, ok := state.AsMap(); ok {
		if c, ok := m["coach"]; ok {
			if s, ok := c.AsString(); ok {
				return s
			}
		}
	}
	return ""
}

func withCoach(coach string) varar.Value {
	return varar.MapValue(map[string]varar.Value{"coach": varar.StrValue(coach)})
}

func Register(s *varar.Steps[varar.Value]) {
	s.Stimulus("agent joins with the agent link as {string}", func(state varar.Value, coach string) (varar.Value, error) {
		return withCoach(coach), nil
	})
	s.Sensor("the coach is {string}", func(state varar.Value, expected string) (string, error) {
		return coachOf(state), nil
	})
}

func State() varar.Value {
	return withCoach("")
}
