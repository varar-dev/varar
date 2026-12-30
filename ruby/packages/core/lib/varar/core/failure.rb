# frozen_string_literal: true

require 'varar/core/cell_diff'
require 'varar/core/failure_anchor'
require 'varar/core/release'
require 'varar/core/result'

module Varar
  module Core
    # Converts a caught step error into the structured ExampleFailure payload —
    # port of failure.ts / failure.py / Failure.java / failure.rs. Shared by
    # every producer so failures are byte-identical across ports.
    #
    # Where TS scrapes an injected `<path>:line:col` stack frame for the failing
    # line, Ruby reads it off the anchor the executor attached (the Rust port
    # does the same): a Ruby backtrace has no synthetic frame to scrape, and the
    # anchor already carries the line the frame would have named.
    module Failures
      module_function

      # A caught step error → the ExampleResult.failure payload.
      #
      # `fallback_line` is used when the error carries no anchor, i.e. it never
      # passed through a step.
      def to_failure(error, _oath_path, fallback_line)
        anchor = FailureAnchor.attached_anchor(error)

        ExampleFailure.new(
          line: anchor ? anchor.start_line : fallback_line,
          message: error.message,
          stack: render_stack(error),
          cells: failing_cells(error),
          anchor: anchor && AnchorRange.new(from: anchor.start_offset, to: anchor.end_offset),
          doc_path: FailureAnchor.attached_doc_path(error)
        )
      end

      # What an example that raised reports in its run result, as keyword
      # arguments for ExampleResult: `failure` for what failed in its steps,
      # `release_failures` for what failed while releasing its state (ADR 0021).
      # An example whose steps passed and whose release raised has only
      # `release_failures`. A release error has no step, so its `line` is the
      # example's first line.
      def to_example_failures(error, oath_path, first_line)
        {
          failure: error.is_a?(ReleaseError) ? nil : to_failure(error, oath_path, first_line),
          release_failures: Release.read(error).map do |e|
            ExampleFailure.new(line: first_line, message: e.message, stack: render_stack(e))
          end
        }
      end

      # Every mismatched cell — table, header-bound row, inline capture or doc
      # string. nil (not an empty array) when the error is not a mismatch, so
      # the key stays absent in the serialized payload.
      def failing_cells(error)
        return nil unless error.is_a?(CellMismatchError)

        failing = error.cells.map { |c| cell_failure(c) }
        failing.empty? ? nil : failing
      end

      def cell_failure(cell)
        difference = cell.difference && CellDifference.new(
          summary: cell.difference.summary,
          path: cell.difference.file&.path,
          media_type: cell.difference.file&.media_type
        )
        CellFailure.new(from: cell.span.start_offset, to: cell.span.end_offset, actual: cell.actual.text,
                        replacement: cell.replacement, media_type: cell.actual_file&.media_type, difference: difference)
      end

      # The files a failure produced (ADR 0023): each mismatched image's actual
      # side, and the picture of its difference when there is one. The shell
      # writes them, relative to the project.
      def produced_files(error)
        return [] unless error.is_a?(CellMismatchError)

        error.cells.flat_map { |c| [c.actual_file, c.difference&.file].compact }
      end

      # Display-only: the message plus Ruby's own backtrace. Runtime-shaped by
      # design (ADR 0014) — no consumer parses it.
      def render_stack(error)
        ([error.message] + Array(error.backtrace)).join("\n")
      end
    end
  end
end
