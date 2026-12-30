# frozen_string_literal: true

require 'varar/core/cell_diff'

module Varar
  module Core
    # The label a doc-string cell carries in a CellMismatch, so its mismatch
    # message reads `doc string: expected … but was …`.
    DOC_STRING_LABEL = 'doc string'

    # Pure comparison of a doc-string step's return against the fence body.
    # Port of doc-string-diff.ts.
    module DocStringDiffs
      module_function

      # A doc string is ONE CELL, compared whole, so a difference is an ordinary
      # CellMismatch and the executor raises the same CellMismatchError as any other
      # cell. `expected`/`actual` are quoted: a doc string routinely differs only
      # in whitespace, and bare text would render a missing trailing newline as
      # no difference at all.
      #
      # nil → no check; equal string → nil (pass); unequal → CellMismatch;
      # non-string → ReturnShapeError.
      def compare_doc_string(returned, content, span)
        return nil if returned.nil?
        raise ReturnShapeError, "expected a doc string (string), got #{returned.class}" unless returned.is_a?(String)
        return nil if returned == content

        CellMismatch.new(label: DOC_STRING_LABEL, span: span,
                         expected: Side.new(value: content, text: content.inspect),
                         actual: Side.new(value: returned, text: returned.inspect),
                         replacement: fits_fence?(returned) ? returned : nil)
      end

      # Whether a fenced block can hold this content as written: every line
      # ends with a newline, and none could be read as the closing fence.
      def fits_fence?(content)
        (content.empty? || content.end_with?("\n")) && !content.match?(/^ {0,3}(```|~~~)/)
      end
    end
  end
end
