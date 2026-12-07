# frozen_string_literal: true

require 'varar/core'

module Varar
  module Runner
    # Collects diagnostics emitted during planning/execution.
    class RecordingReporter
      attr_reader :diagnostics

      def initialize
        @diagnostics = []
      end

      def diagnostic(diagnostic)
        @diagnostics << diagnostic
      end
    end

    module_function

    def plan_oath(path, source, registry, workspace)
      Core::Plan.plan(Core::Parse.parse(path, source), registry, workspace)
    end

    # Pair each PlannedExample with its lazy run closure, in plan order.
    # +contexts+ carries the create_context/release_context ports (ADR 0021).
    def examples_with_runs(execution_plan, contexts, reporter)
      reporter_cb = ->(d) { reporter.diagnostic(d) }
      queue = Core::Execute.collect_examples(execution_plan, create_context: contexts.create_context,
                                                             release_context: contexts.release_context,
                                                             reporter: reporter_cb)
      execution_plan.examples.zip(queue).map { |example, queued| [example, queued.run] }
    end
  end
end
