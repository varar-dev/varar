# frozen_string_literal: true

module Varar
  module Core
    # One checked column of one header-bound row: the cell text and its span.
    RowCheck = Data.define(:column, :value, :span)

    # One side of a mismatched cell: the value that was compared, and that
    # value in the oath's notation. `fallback` is true when `text` is only a
    # rendering of last resort (an `inspect`): an adapter then shows the raw
    # values rather than the text.
    Side = Data.define(:value, :text, :fallback) do
      def initialize(value:, text:, fallback: false)
        super
      end
    end

    # A file the run produces: where it goes, relative to the project, what it
    # is, and its bytes. The shell writes it (ADR 0023).
    FileContent = Data.define(:path, :media_type, :bytes)

    # How a cell's two sides differ, in words, and optionally as a file (a
    # picture of the difference between two images).
    Difference = Data.define(:summary, :file) do
      def initialize(summary:, file: nil)
        super
      end
    end

    # One CELL whose two sides differ — the atomic value a sensor checks
    # against the document. A cell is a table cell, a header-bound row's cell,
    # a value captured from a paragraph by an expression parameter, a doc
    # string or an image; all land here. `label` names the cell (a header
    # cell's text, `cell N` for an inline capture, `doc string`, `image`).
    #
    # `replacement` is the exact text that, put at `span`, would make the cell
    # pass (ADR 0024). It is set only when the core knows the text is in the
    # oath's own notation: a table cell, a doc string's content, a parameter
    # rendered by its type's format. It is nil for a fallback rendering, for
    # an image (accepted by copying a file), and for a text the cell cannot
    # hold.
    CellMismatch = Data.define(:label, :span, :expected, :actual, :difference, :replacement) do
      def initialize(label:, span:, expected:, actual:, difference: nil, replacement: nil)
        super
      end

      # A cell compared as text: the text is the value.
      def self.text(label, span, expected, actual)
        new(label: label, span: span, expected: Side.new(value: expected, text: expected),
            actual: Side.new(value: actual, text: actual),
            replacement: CellDiffs.fits_table_cell?(actual) ? actual : nil)
      end

      # `label: expected <expected> but was <actual>`, and how they differ.
      def message
        base = "#{label}: expected #{expected.text} but was #{actual.text}"
        difference ? "#{base} (#{difference.summary})" : base
      end

      # The file the actual side is, when it is one (an image).
      def actual_file
        actual.value.is_a?(FileContent) ? actual.value : nil
      end

      # The wire extras shared by the run result and the conformance trace
      # (ADR 0023, 0024): the replacement when there is one, the media type
      # when the actual side is a file — `actual` is then its path — and how
      # the two sides differ.
      def extras
        out = {}
        out['replacement'] = replacement unless replacement.nil?
        out['mediaType'] = actual_file.media_type if actual_file
        if difference
          how = { 'summary' => difference.summary }
          if difference.file
            how['path'] = difference.file.path
            how['mediaType'] = difference.file.media_type
          end
          out['difference'] = how
        end
        out
      end
    end

    # The step returned the wrong type/shape — an author mistake, not a value diff.
    class ReturnShapeError < StandardError; end

    # Raised when one or more compared CELLS differ — an inline capture, a table
    # cell, or a header-bound row's cell.
    class CellMismatchError < StandardError
      attr_reader :cells

      def initialize(cells)
        @cells = cells
        super(cells.map(&:message).join('; '))
      end
    end

    # Pure comparison of row/table step returns against the authored cells.
    # Port of cell-diff.ts.
    module CellDiffs
      module_function

      # Whether a table cell can hold this text as written: a cell reaches a
      # step trimmed, ends at an unescaped `|`, and is one line. The trim is
      # JavaScript's, as in the reference.
      def fits_table_cell?(text)
        !text.match?(/\A[\p{Space}\uFEFF]|[\p{Space}\uFEFF]\z|[\r\n]|(\A|[^\\])\|/)
      end

      # Display rules 2-4 of the mismatch-rendering chain (rule 1, the
      # parameter type's `format`, is applied in param_diff). A string renders
      # as-is, other primitives via to_s, anything else via inspect. The
      # inspect fallback is port-native and deliberately outside conformance.
      def render_cell_value(value)
        return value if value.is_a?(String)
        return value.to_s if value.nil? || value == true || value == false ||
                             value.is_a?(Integer) || value.is_a?(Float)

        value.inspect
      end

      # Compare a row step's returned Hash against the row's cells, answering
      # the cells that differ. Only columns
      # present on +returned+ are checked; a non-Hash return checks nothing.
      def compare_row(returned, checks)
        return [] unless returned.is_a?(Hash)

        check_record_columns(returned, checks.map(&:column), '')
        checks.filter_map do |check|
          next unless returned.key?(check.column)

          actual = render_cell_value(returned[check.column])
          CellMismatch.text(check.column, check.span, check.value, actual) unless actual == check.value
        end
      end

      # A returned record checks only the columns it has (#114), so its keys must
      # be columns of the table — a misspelt key would otherwise check nothing —
      # and it must have at least one, or it checks nothing at all.
      def check_record_columns(record, columns, where)
        unknown = record.keys.find { |key| !columns.include?(key) }
        raise ReturnShapeError, "#{where}unknown column \"#{unknown}\"" unless unknown.nil?
        return if columns.any? { |column| record.key?(column) }

        raise ReturnShapeError, "#{where}returned no column of the table"
      end

      # Compare a whole-table step's returned table against the input table (the
      # header row is labels, never compared). +returned+: nil (no checks), Array
      # of Arrays (positional), which reproduces every column of every row, or
      # Array of Hashes (keyed by header), which checks only the columns each
      # record has — so a table can carry columns for people alone, such as a
      # "why" column, that no step echoes back (#114). Cells compare as exact
      # strings. A record key that is no column, or a record with no column at
      # all, is a ReturnShapeError. Answers the cells that differ.
      def compare_table(returned, input_table)
        return [] if returned.nil?
        raise ReturnShapeError, "expected a table (array of rows), got #{returned.class}" unless returned.is_a?(Array)

        columns = input_table.header.cells
        data_rows = input_table.rows
        if returned.length != data_rows.length
          raise ReturnShapeError, "expected #{data_rows.length} row(s), got #{returned.length}"
        end

        all_arrays = returned.all?(Array)
        all_records = returned.all?(Hash)
        raise ReturnShapeError, 'table rows must be all arrays or all objects' if !all_arrays && !all_records

        diffs = []
        data_rows.each_with_index do |row, i|
          ret = returned[i]
          check_record_columns(ret, columns, "row #{i}: ") if all_records
          if all_arrays && ret.length != columns.length
            raise ReturnShapeError, "row #{i}: expected #{columns.length} column(s), got #{ret.length}"
          end

          columns.each_with_index do |column, j|
            next if all_records && !ret.key?(column)

            actual_value = all_arrays ? ret[j] : ret[column]
            expected = j < row.cells.length ? row.cells[j] : ''
            actual = render_cell_value(actual_value)
            span = j < row.cell_spans.length ? row.cell_spans[j] : row.span
            diffs << CellMismatch.text(column, span, expected, actual) unless actual == expected
          end
        end
        diffs
      end
    end
  end
end
