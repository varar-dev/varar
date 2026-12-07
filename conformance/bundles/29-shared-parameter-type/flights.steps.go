// Go sibling of flights.steps.ts (bundle 29-shared-parameter-type).
package fixture

import (
	"github.com/varar-dev/varar/go/varar"
)

// Flights is this step file's own state; places.steps.go has another.
type Flights struct {
	Dest string
}

// RegisterFlights uses {airport}, which RegisterPlaces (places.steps.go)
// declares. Parameter types live in one registry for the whole project, so the
// name resolves here — and this file registers FIRST (bundles register their
// step files in name order), so the bundle also pins that a type may be
// declared after the steps that use it.
func RegisterFlights(s *varar.Steps[Flights]) {
	s.Stimulus("I fly to {airport}", func(state Flights, dest string) (Flights, error) {
		return Flights{Dest: dest}, nil
	})
	// The trailing "." is matched literally, so {word} captures just the code.
	s.Sensor("The destination code is {word}.", func(state Flights, expected string) (string, error) {
		return state.Dest, nil
	})
}

// FlightsState is the fresh initial state of this step file.
func FlightsState() Flights {
	return Flights{}
}
