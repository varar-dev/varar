// Go sibling of boundaries.steps.ts (bundle 24-matching-boundaries).
package fixture

import "github.com/varar-dev/varar/go/varar"

func noop(state varar.Value, args []varar.Value) (*varar.Value, error) {
	return nil, nil
}

func Register(s *varar.Steps[varar.Value]) {
	// `kg` is glued to the parameter: in a sentence it is part of the word `5kg`.
	s.Stimulus("it weighs {int}kg", noop)
	// `(s)` may be absent, so the sentence's word is `cucumber` or `cucumbers`.
	s.Stimulus("I have {int} cucumber(s) in my belly", noop)
	// Only one of `red` and `green` is ever in the sentence.
	s.Stimulus("the light is red/green", noop)
	// Matches inside `blog in`: an expression is not anchored to word boundaries.
	s.Stimulus("log in", noop)
	s.Stimulus("the café serves {int} crêpes today", noop)
	// No word at all to recognise it by.
	s.Stimulus("{int}%", noop)
}

func State() varar.Value {
	return varar.NullValue
}
