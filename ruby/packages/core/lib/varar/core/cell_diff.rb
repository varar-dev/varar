# frozen_string_literal: true

module Varar
  module Core
    # One checked column of one header-bound row: the cell text and its span.
    RowCheck = Data.define(:column, :value, :span)

    # The verdict for one comparison of one CELL — the atomic value a sensor
    # checks against the document. A cell is a table cell, a header-bound row's
    # cell, or a value captured from a paragraph by an expression parameter; all
    # three land here. `column` labels the cell (a header cell's text, or `arg N`
    # for an inline capture).
    # expected_value/actual_value/formatted are adapter-facing, never serialized.
    CellDiff = Data.define(:column, :span, :expected, :actual, :ok,
                           :expected_value, :actual_value, :formatted) do
      def initialize(column:, span:, expected:, actual:, ok:,
                     expected_value: nil, actual_value: nil, formatted: false)
        super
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
        super(cells.map { |c| "#{c.column}: expected #{c.expected} but was #{c.actual}" }.join('; '))
      end
    end

    # Pure comparison of row/table step returns against the authored cells.
    # Port of cell-diff.ts.
    module CellDiffs
      module_function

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

      # Compare a row step's returned Hash against the row's cells. Only columns
      # present on +returned+ are checked; a non-Hash return checks nothing.
      def compare_row(returned, checks)
        return [] unless returned.is_a?(Hash)

        check_record_columns(returned, checks.map(&:column), '')
        checks.filter_map do |check|
          next unless returned.key?(check.column)

          actual = render_cell_value(returned[check.column])
          CellDiff.new(column: check.column, span: check.span, expected: check.value,
                       actual: actual, ok: actual == check.value)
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
      # all, is a ReturnShapeError.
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
            diffs << CellDiff.new(column: column, span: span, expected: expected, actual: actual,
                                  ok: actual == expected)
          end
        end
        diffs
      end
    end
  end
end
