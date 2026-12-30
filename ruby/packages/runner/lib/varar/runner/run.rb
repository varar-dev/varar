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

    # One discovered oath, planned: its path (POSIX, relative to the root),
    # its source and its plan.
    PlannedOath = Data.define(:path, :source, :plan)

    module_function

    # +levels+ is the config's `diagnostics`: the level per configurable
    # diagnostic, which decides whether one fails the run.
    def plan_oath(path, source, registry, workspace, levels = {})
      Core::Plan.plan(Core::Parse.parse(path, source), registry, workspace, levels)
    end

    # Plan every discovered oath — whatever group the run picked: planning,
    # diagnostics and drift detection cover every example (ADR 0020).
    # `path`, not the basename: doc.path is an oath's identity in every port,
    # so a relative reference resolves alike and two same-named oaths in
    # different directories stay distinct (ADR 0016).
    def plan_oaths(oath_files, root, registry, workspace, levels = {})
      oath_files.map do |file|
        path = rel_posix(file, root)
        source = File.read(file, encoding: 'UTF-8')
        PlannedOath.new(path: path, source: source, plan: plan_oath(path, source, registry, workspace, levels))
      end
    end

    # Pair each PlannedExample with its lazy run closure, in plan order.
    # +contexts+ carries the create_context/release_context ports (ADR 0021).
    # +root+ is the project's directory, the one varar.config.json is in: an
    # image block's file (ADR 0023) is resolved against it, so the project's
    # comparator gets a path it can open.
    def examples_with_runs(execution_plan, contexts, reporter, root = nil)
      reporter_cb = ->(d) { reporter.diagnostic(d) }
      resolve_image = root && ->(path) { File.join(root, path) }
      queue = Core::Execute.collect_examples(execution_plan, create_context: contexts.create_context,
                                                             release_context: contexts.release_context,
                                                             reporter: reporter_cb,
                                                             resolve_image: resolve_image)
      execution_plan.examples.zip(queue).map { |example, queued| [example, queued.run] }
    end
  end
end
