require "varar"

# A stimulus returns the complete next state (a Hash), or nothing. A number is
# neither, and must fail the step with ReturnShapeError rather than become the
# state the next step reads (#172).
steps(-> { { a: 0 } }) do
  stimulus("I return the number 42 as the state") { |_state| 42 }
end
