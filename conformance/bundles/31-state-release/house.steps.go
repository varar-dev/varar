// Go sibling of house.steps.ts (bundle 31-state-release).
package fixture

import (
	"fmt"
	"strings"

	"github.com/varar-dev/varar/go/varar"
)

// Every acquire and release, in order, for the last example to read. Package
// scope on purpose: it must outlive the examples it records.
var (
	log          []string
	houses       int
	collapseNext bool
)

// Reset forgets every house, so the bundle can run more than once in a process.
func Reset() {
	log = nil
	houses = 0
	collapseNext = false
}

// Opening is a door or a window. It is released through Go's own release
// protocol, io.Closer, and its release sees what failed the example through
// the run context. A jammed one is still logged as released, then fails.
type Opening struct {
	house  int
	name   string
	run    *varar.RunContext
	jammed bool
}

func newOpening(house int, name string, run *varar.RunContext) *Opening {
	log = append(log, fmt.Sprintf("house %d: acquire %s", house, name))
	return &Opening{house: house, name: name, run: run}
}

// Close releases the opening.
func (o *Opening) Close() error {
	line := fmt.Sprintf("house %d: release %s", o.house, o.name)
	if seen := o.run.Failure(); seen != nil {
		line += ", seeing: " + seen.Error()
	}
	log = append(log, line)
	if o.jammed {
		return fmt.Errorf("the %s jammed", o.name)
	}
	return nil
}

// House is this step file's state.
type House struct {
	Door    *Opening
	Window  *Opening
	Painted bool
}

// HouseState is the fresh state of this step file: it acquires a door, then a
// window, each registered for release as it is acquired.
func HouseState(run *varar.RunContext) (House, error) {
	houses++
	number := houses
	door := varar.Use(run, newOpening(number, "door", run))
	if collapseNext {
		collapseNext = false
		return House{}, fmt.Errorf("house %d fell down", number)
	}
	window := varar.Use(run, newOpening(number, "window", run))
	return House{Door: door, Window: window}, nil
}

// RegisterHouse registers this step file's steps.
func RegisterHouse(s *varar.Steps[House]) {
	s.Stimulus("I build a house", func(house House) (House, error) {
		return house, nil
	})

	s.Stimulus("I build a house with a jammed door", func(house House) (House, error) {
		house.Door.jammed = true
		return house, nil
	})

	s.Stimulus("I build a house with a jammed door and a jammed window", func(house House) (House, error) {
		house.Door.jammed = true
		house.Window.jammed = true
		return house, nil
	})

	// Replaces the state with a new value holding the same openings.
	s.Stimulus("I paint the house", func(house House) (House, error) {
		return House{Door: house.Door, Window: house.Window, Painted: true}, nil
	})

	s.Stimulus("The next house falls down while it is built", func(house House) (House, error) {
		collapseNext = true
		return house, nil
	})

	s.Stimulus("The roof falls in", func(house House) (House, error) {
		return house, fmt.Errorf("the roof fell in")
	})

	s.Sensor("The house has {int} openings", func(house House, openings int) (int, error) {
		return len([]*Opening{house.Door, house.Window}), nil
	})

	s.Sensor("The log reads:", func(house House, text string) (string, error) {
		return strings.Join(log, "\n") + "\n", nil
	})
}
