# frozen_string_literal: true

require 'varar/core/cell_diff'

module Varar
  module Core
    # Compare a sensor's returned inline actuals against captured document
    # values. Port of param-diff.ts.
    module ParamDiff
      module_function

      # One side of a parameter mismatch. The parameter type's format wins
      # (document notation), else the shared string/primitive/inspect chain,
      # marked as a fallback; a raising formatter falls through.
      def param_side(value, format)
        if format
          begin
            return Side.new(value: value, text: format.call(value))
          rescue StandardError
            # fall through to the native rendering
          end
        end
        Side.new(value: value, text: CellDiffs.render_cell_value(value), fallback: true)
      end

      # Compare returned actuals against expected document values, answering
      # the cells that differ. Arrays align 1:1; structural equality (==)
      # compares by value across references.
      def compare_params(returned, expected, param_spans, source_texts, formats = nil)
        expected.each_index.filter_map do |i|
          next if returned[i] == expected[i]

          format = formats && i < formats.length ? formats[i] : nil
          expected_side = if i < source_texts.length
                            Side.new(value: expected[i], text: source_texts[i])
                          else
                            param_side(expected[i], format)
                          end
          actual = param_side(returned[i], format)
          # A text the type's format wrote is in the oath's notation (ADR 0024).
          CellMismatch.new(label: "cell #{i + 1}", span: param_spans[i], expected: expected_side,
                           actual: actual, replacement: actual.fallback ? nil : actual.text)
        end
      end
    end
  end
end
