# frozen_string_literal: true

require 'varar'
require_relative '../../lib/bar_chart'

steps(-> { { sales: [] } }) do
  stimulus('Sales were {int}, {int} and {int}') { |_state, a, b, c| { sales: [a, b, c] } }

  # The image after the sentence is this sensor's one slot: it returns the
  # chart it drew, and the comparator registered for SVG decides whether it is
  # the one in the oath.
  sensor('The chart looks like this:') { |state, _image| BarChart.draw(state[:sales]) }
end
