require "varar"

# The built-in {float}: a whole number, a negative fraction and an exponent
# all match it, and arrive as Floats.
steps do
  sensor("Half of {float} is {float}.") { |_state, x, _half| [x, x / 2] }
end
