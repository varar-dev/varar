require "varar"

# Every sensor returns the WRONG value on purpose. The golden pins each
# mismatched cell's `replacement` (ADR 0024): the exact text that would make
# the cell pass, or its absence when the core cannot write one.
steps do
  param("mark", '[A-Z]\d')

  sensor("The shelf holds {int} books") { |_state, _count| 6 }

  sensor("The title is {string}") { |_state, _title| "Dune's end" }
  sensor("The author is {string}") { |_state, _author| 'the "other" Herbert' }
  sensor("The motto is {string}") { |_state, _motto| %("Fear" isn't it) }

  sensor("Books of the genre {word} are here") { |_state, _genre| "science" }

  # {mark} has no format, so its text is only a rendering.
  sensor("The shelf mark is {mark}") { |_state, _mark| "B2" }

  sensor("The blurb reads:") { |_state, _blurb| "A girl and a sea.\n" }
  sensor("The dedication reads:") { |_state, _dedication| "For the planners." }

  # The first row's note would end the cell; the second row's is fine.
  sensor("The catalogue lists:") do |_state, _rows|
    [["Dune", "first | of six"], ["Emma", "a classic"]]
  end
end
