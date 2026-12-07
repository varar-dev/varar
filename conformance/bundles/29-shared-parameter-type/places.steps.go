// Go sibling of places.steps.ts (bundle 29-shared-parameter-type).
package fixture

import (
	"strings"

	"github.com/varar-dev/varar/go/varar"
)

// Places is this step file's own state; flights.steps.go has another.
type Places struct {
	CheckedInAt string
}

// RegisterPlaces declares {airport} once, for every step file: IATA code,
// lowercased by the parse function. flights.steps.go asserts the lowercasing
// (the .md says "osl"), so the parse function declared HERE must run for a
// step THERE.
func RegisterPlaces(s *varar.Steps[Places]) {
	s.Param("airport", "[A-Z]{3}", func(g []string) string {
		return strings.ToLower(g[0])
	})

	s.Stimulus("I check in at {airport}", func(state Places, checkedInAt string) (Places, error) {
		return Places{CheckedInAt: checkedInAt}, nil
	})
	// Runs after flights.steps.go has written its own state. Each step file has
	// its own state, so this one still holds the check-in; a harness that shared
	// one state between step files would have lost it, and this sensor fails.
	s.Sensor("I checked in at {airport}", func(state Places, expected string) (string, error) {
		return state.CheckedInAt, nil
	})
}

// PlacesState is the fresh initial state of this step file.
func PlacesState() Places {
	return Places{}
}
