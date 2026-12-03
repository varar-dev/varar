# frozen_string_literal: true

require 'varar/core'

module Varar
  module Runner
    # One plan diagnostic an adapter reports as a failing test: its name (always
    # carrying `varar:diagnostic:<code>`), the oath line it sits on, and the
    # located failure message.
    DiagnosticFailure = Data.define(:code, :name, :line, :message)

    module_function

    # Plan diagnostics are authoring mistakes — an ambiguous step, a broken
    # reference — and fail the run in every port (ADR 0016): one failing test per
    # error-severity diagnostic, named and worded the same everywhere. Located,
    # so the runner's output says where the mistake is. Pure; the adapter turns
    # each into a test in the oath's own group/class. Diagnostic tests record no
    # run result: the run-result file holds examples only.
    def diagnostic_failures(plan, path)
      plan.diagnostics.select { |d| d.severity == 'error' }.map do |d|
        DiagnosticFailure.new(
          code: d.code,
          name: "varar:diagnostic:#{d.code}",
          line: d.span.start_line,
          message: "#{path}:#{d.span.start_line}:#{d.span.start_col}: #{d.message}"
        )
      end
    end

    # Render a step failure as a human-readable, markdown-anchored string,
    # dispatching on the concrete error type. Port of render.py.
    def render_failure(error, _source, path)
      case error
      when Core::CellMismatchError
        lines = ["Cell mismatch in #{path}:"]
        failing = error.cells.reject(&:ok)
        lines << '  (no failing cells)' if failing.empty?
        failing.each do |cell|
          lines << "  line #{cell.span.start_line} | column '#{cell.column}' — " \
                   "expected: #{cell.expected.inspect}, actual: #{cell.actual.inspect}"
        end
        lines.join("\n")
      when Core::ReturnShapeError
        error.message
      else
        "#{error.class}: #{error.message}"
      end
    end
  end
end
