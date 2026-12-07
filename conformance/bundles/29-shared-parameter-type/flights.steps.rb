require "varar"

# Uses {airport}, which places.steps.rb declares. Parameter types live in one
# registry for the whole project, so the name resolves here — and this file
# loads FIRST (bundles load their step files in name order), so the bundle
# also pins that a type may be declared after the steps that use it.
steps do
  stimulus("I fly to {airport}") { |_state, dest| { dest: dest } }

  # The trailing "." is matched literally, so {word} captures just the code.
  sensor("The destination code is {word}.") { |state, _expected| state[:dest] }
end
