require "varar"

steps do
  # `kg` is glued to the parameter: in a sentence it is part of the word `5kg`.
  stimulus("it weighs {int}kg") { |_state, _n| }

  # `(s)` may be absent, so the sentence's word is `cucumber` or `cucumbers`.
  stimulus("I have {int} cucumber(s) in my belly") { |_state, _n| }

  # Only one of `red` and `green` is ever in the sentence.
  stimulus("the light is red/green") { |_state| }

  # Matches inside `blog in`: an expression is not anchored to word boundaries.
  stimulus("log in") { |_state| }

  stimulus("the café serves {int} crêpes today") { |_state, _n| }

  # No word at all to recognise it by.
  stimulus("{int}%") { |_state, _n| }
end
