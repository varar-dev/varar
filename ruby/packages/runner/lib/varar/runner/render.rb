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

    # Every adapter here can show one error per test. When releasing the
    # example's state also failed (ADR 0021), the example's own failure stays
    # the error shown, and the release errors are appended to its message. A
    # passed example whose release failed raises a ReleaseError, which already
    # says so: nil then, as when nothing failed in release.
    def release_failures_note(error)
      released = Core::Release.read(error)
      return nil if released.empty? || error.is_a?(Core::ReleaseError)

      "\n\nReleasing the example's state also failed:\n#{released.map { |r| "  - #{r.message}" }.join("\n")}"
    end

    # +error+ with the release errors appended to its message — a copy, as
    # Exception#exception makes it, keeping class and backtrace.
    def with_release_failures(error)
      note = release_failures_note(error)
      note ? error.exception("#{error.message}#{note}") : error
    end

    # Render a step failure as a human-readable, markdown-anchored string,
    # dispatching on the concrete error type. Port of render.py.
    def render_failure(error, _source, path)
      case error
      when Core::CellMismatchError
        lines = ["Cell mismatch in #{path}:"]
        error.cells.each do |cell|
          how = cell.difference ? " (#{cell.difference.summary})" : ''
          lines << "  line #{cell.span.start_line} | #{cell.label} — " \
                   "expected: #{cell.expected.text.inspect}, actual: #{cell.actual.text.inspect}#{how}"
        end
        lines.join("\n")
      when Core::ReturnShapeError, Core::ComparatorError
        error.message
      else
        "#{error.class}: #{error.message}"
      end
    end
  end
end
