# frozen_string_literal: true

# A bar per value, as an SVG document.
module BarChart
  BAR = 16
  GAP = 8
  UNIT = 8

  module_function

  def draw(values)
    width = GAP + (values.length * (BAR + GAP))
    height = GAP + ((values.max || 0) * UNIT) + GAP
    bars = values.each_with_index.map do |value, i|
      x = GAP + (i * (BAR + GAP))
      y = height - GAP - (value * UNIT)
      %(  <rect x="#{x}" y="#{y}" width="#{BAR}" height="#{value * UNIT}" fill="#2662a8"/>\n)
    end
    %(<svg xmlns="http://www.w3.org/2000/svg" width="#{width}" height="#{height}">\n#{bars.join}</svg>\n)
  end
end
