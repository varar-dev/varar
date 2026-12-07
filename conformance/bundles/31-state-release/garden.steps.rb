require "varar"

# A second step file, created after the house in its example, so released
# before it. Its gate jams, and the order of the example's release failures
# shows which was released first.
steps(lambda do |run|
  gate = run.use({ jammed: false }) { |g| raise "the gate jammed" if g[:jammed] }
  { gate: gate }
end) do
  stimulus("I plant a garden with a jammed gate") do |garden|
    garden[:gate][:jammed] = true
    nil
  end
end
