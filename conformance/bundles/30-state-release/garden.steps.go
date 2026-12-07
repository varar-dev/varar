// Go sibling of garden.steps.ts (bundle 30-state-release).
//
// A second step file, created after the house in its example, so released
// before it. Its gate jams, and the order of the example's release failures
// shows which was released first.
package fixture

import (
	"errors"

	"github.com/varar-dev/varar/go/varar"
)

// Gate is released through io.Closer.
type Gate struct {
	jammed bool
}

// Close releases the gate.
func (g *Gate) Close() error {
	if g.jammed {
		return errors.New("the gate jammed")
	}
	return nil
}

// Garden is this step file's state.
type Garden struct {
	Gate *Gate
}

// GardenState is the fresh state of this step file.
func GardenState(run *varar.RunContext) (Garden, error) {
	return Garden{Gate: varar.Use(run, &Gate{})}, nil
}

// RegisterGarden registers this step file's steps.
func RegisterGarden(s *varar.Steps[Garden]) {
	s.Stimulus("I plant a garden with a jammed gate", func(garden Garden) (Garden, error) {
		garden.Gate.jammed = true
		return garden, nil
	})
}
