# frozen_string_literal: true

require 'rspec/core'
require 'varar/runner'

module Varar
  # RSpec adapter. One call defines an RSpec example group per oath matched by
  # varar.config.json, with one `it` per Markdown example (header-bound rows are
  # separate examples) and a drift gate. See ADR 0005.
  #
  #   # spec/varar_spec.rb
  #   require "varar/rspec"
  #   Varar::RSpec.generate
  module RSpec
    VERSION = '0.11.0'

    module_function

    def generate(root: nil)
      root ||= File.dirname(caller_locations(1, 1).first.path)
      root = File.expand_path(root)
      cfg = Config.read_config(root)
      oaths = Runner.find_oaths(cfg.docs_include, cfg.docs_exclude, root)
      # The group VARAR_GROUP picked (ADR 0020). An undeclared group or a
      # missing selection file raises here, while the spec file loads — before
      # any example runs.
      group = Runner.group_from_env
      selector = group && Runner.resolve_group(root, cfg, group, oaths.map { |p| Runner.rel_posix(p, root) })
      loaded = Runner.load_steps(cfg.steps, root, group: group)
      store = Runner.create_file_baseline_store(root)
      update = %w[1 true].include?(ENV.fetch('VARAR_UPDATE', nil))

      # Run results for the language server (ADR 0014). RSpec has no per-oath
      # completion hook here, so each group flushes its own oath in after(:all).
      results = Runner::Results.new(group: group)

      # Drop baselines for oaths the config no longer discovers. Reconciliation is
      # per-oath and never sees a path that has gone, so the lock would otherwise
      # accumulate dead entries forever (#70). Once per run, keyed off the config
      # globs — which here IS the full set, since generate always discovers
      # everything.
      Core::Drifts.prune_baselines(store, oaths.map { |p| Runner.rel_posix(p, root) }, update: update)

      workspace = project_workspace(oaths, root)

      # Every oath is planned whatever the group — diagnostics and drift cover
      # them all — and the group selects over the whole project at once, so a
      # selection file line that selects nothing raises before any example runs.
      planned = Runner.plan_oaths(oaths, root, loaded.registry, workspace, cfg.diagnostics)
      selection = Runner.selection(group, selector, planned)

      planned.each do |oath|
        define_group(oath, root, loaded, store, update, results, workspace, selection)
      end
    end

    # Whether a section is a standalone example depends on whether another oath
    # references it, which is whole-project knowledge (ADR 0016). Built from the
    # config globs — the full set, for the same reason baseline pruning is.
    # The sources of every oath this plan's steps were spliced in from (ADR
    # 0016). Their hashes go in the run record, so a consumer can tell a stale
    # failure from a live one.
    def referenced_sources(plan, workspace)
      plan.examples.flat_map { |ex| ex.steps.map(&:doc_path) }.compact.uniq.each_with_object({}) do |path, out|
        doc = workspace.docs[path]
        out[path] = doc.source if doc
      end
    end

    def project_workspace(oaths, root)
      docs = oaths.filter_map do |path|
        Core::Parse.parse(Runner.rel_posix(path, root), File.read(path, encoding: 'UTF-8'))
      rescue SystemCallError
        nil
      end
      Core::Reference.build_workspace(docs)
    end

    def define_group(oath, root, loaded, store, update, results, workspace, selection)
      rel = oath.path
      source = oath.source
      plan = oath.plan
      referenced = referenced_sources(plan, workspace)
      pairs = Runner.examples_with_runs(plan, loaded.contexts, Runner::RecordingReporter.new, root)
      # A paragraph that became an example (#120) is named on stderr when the
      # baseline is rewritten — a notice, never a failure.
      notify = ->(line) { $stderr.write("#{line}\n") }
      drifts = Core::Drifts.reconcile_drift(store, rel, plan.doc, plan, update: update, notify: notify)
      diagnostics = Runner.diagnostic_failures(plan, rel)

      ::RSpec.describe(rel) do
        pairs.each do |example, run|
          # Lines in THIS oath: a step a reference block spliced in from
          # another oath (ADR 0016) contributes none, since its line is not in
          # this file.
          lines = example.steps.reject(&:doc_path).map { |s| s.match_span.start_line }.uniq
          # Outside the group the run picked (ADR 0020): RSpec's own skip, and
          # `skipped` in the run result — never run, never failed.
          unless selection.selected?(rel, example.key)
            it(example.name) do
              results.record(rel, source, Core::ExampleResult.new(
                                            name: example.name, status: 'skipped', lines: lines
                                          ), referenced)
              skip(Runner.not_in_group_message(selection.group))
            end
            next
          end

          # A var diff surfaces as a failure carrying the span-anchored render;
          # any other exception propagates. RSpec reports both as failures.
          it(example.name) do
            run.call
          rescue StandardError => e
            # Recorded here, where the error object is still in hand: to_failure
            # reads the anchor the executor attached to it.
            results.record(rel, source, Core::ExampleResult.new(
                                          name: example.name, status: 'failed', lines: lines,
                                          **Core::Failures.to_example_failures(e, rel, lines.first || 0)
                                        ), referenced)
            # What a mismatched image produced (ADR 0023), written with the results.
            results.produce(e)
            # Release errors (ADR 0021) are appended to the example's own
            # failure — RSpec shows one error per example.
            note = Runner.release_failures_note(e)
            raise "#{Runner.render_failure(e, source, rel)}#{note}" if RSpec.var_diff_error?(e)

            raise Runner.with_release_failures(e)
          else
            results.record(rel, source, Core::ExampleResult.new(
                                          name: example.name, status: 'passed', lines: lines
                                        ), referenced)
          end
        end

        drifts.each do |drift|
          message = Core::Diagnostics.drift_detected(drift.name, drift.span).message
          it("var drift at line #{drift.line}") { raise message }
        end

        # An authoring mistake (ambiguous step, broken reference) fails the run
        # rather than planning to nothing (ADR 0016). Records no run result.
        diagnostics.each do |diagnostic|
          it("#{diagnostic.name} at line #{diagnostic.line}") { raise diagnostic.message }
        end

        # This oath's examples are all in — write its results. A passing oath is
        # written too: a stale file would keep a diagnostic on screen that this
        # run has just cleared.
        after(:all) { results.flush(root, rel) }
      end
    end

    def var_diff_error?(error)
      error.is_a?(Core::CellMismatchError) ||
        error.is_a?(Core::ReturnShapeError) || error.is_a?(Core::UnexpectedPassError) ||
        error.is_a?(Core::ComparatorError)
    end
  end
end
