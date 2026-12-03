require "varar"

# The second stimulus returns nothing. The state it was handed must carry on to
# the sensor untouched, so :a reads back 1. An executor that stored the
# "nothing" as the next state would read back 0 (#171).
steps(-> { { a: 0 } }) do
  stimulus("I set a to 1") { |_state| { a: 1 } }

  stimulus("I change nothing") { |_state| nil }

  sensor("Then a is {int}") { |state, _a| (state || {})[:a] || 0 }
end
