# frozen_string_literal: true

require 'varar/core/span'

module Varar
  module Core
    # Parse a Markdown/Gherkin table row into trimmed cells and per-cell source
    # spans. Port of table-cells.ts. All offsets count UTF-16 code units.
    module TableCells
      module_function

      # Split a `| a | b |` row into [cells, cell_spans]. +line_start_offset+
      # is the UTF-16 offset of the row's first character within the source
      # +idx+ (an Offsets.index) indexes. The outer pipes and any indentation
      # are optional, per GFM.
      def parse_row_cells(line_text, line_start_offset, idx)
        inner, inner_start_cp = inner_row(line_text)
        inner_start_u16 = Offsets.to_utf16_offset(line_text, inner_start_cp)

        cells = []
        cell_spans = []
        cursor = 0 # running UTF-16 position within inner

        split_on_pipe(inner).each do |seg|
          trimmed = seg.strip
          leading = Offsets.utf16_len(seg) - Offsets.utf16_len(seg.lstrip)
          abs_start = line_start_offset + inner_start_u16 + cursor + leading
          cells << trimmed
          cell_spans << Offsets.span_at(idx, abs_start, abs_start + Offsets.utf16_len(trimmed))
          cursor += Offsets.utf16_len(seg) + 1 # +1 for the '|' delimiter
        end

        [cells, cell_spans]
      end

      # The number of cells parse_row_cells finds in +line_text+.
      def column_count(line_text)
        split_on_pipe(inner_row(line_text).first).length
      end

      # The row without its indentation and without the one outer pipe each end
      # may have, and the code-point index it starts at.
      def inner_row(line_text)
        start = line_text.length - line_text.lstrip.length
        start += 1 if line_text[start] == '|'
        [line_text[start..].rstrip.delete_suffix('|'), start]
      end

      # split(-1) keeps trailing empty segments, matching JS/Python split; an
      # empty string is one empty segment there, but none in Ruby.
      def split_on_pipe(inner)
        inner.empty? ? [''] : inner.split('|', -1)
      end
    end
  end
end
