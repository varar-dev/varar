require "varar"

# A soft line break reads as a space: these steps match across wrapped lines,
# and a {string} that wraps captures its words joined by one space.
steps(-> { { coach: "" } }) do
  stimulus("agent joins with the agent link as {string}") { |_state, coach| { coach: coach } }

  sensor("the coach is {string}") { |state, _coach| state[:coach] }
end
