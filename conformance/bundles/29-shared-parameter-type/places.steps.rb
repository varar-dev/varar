require "varar"

steps do
  # Declares {airport} once, for every step file: IATA code, lowercased by the
  # parse function. flights.steps.rb asserts the lowercasing (the .md says
  # "osl"), so the parse function declared HERE must run for a step THERE.
  param("airport", "[A-Z]{3}", parse: ->(code) { code.downcase })

  stimulus("I check in at {airport}") { |_state, checked_in_at| { checked_in_at: checked_in_at } }
end
