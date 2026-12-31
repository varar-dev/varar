# frozen_string_literal: true

require 'minitest'
require 'varar/runner'

module Varar
  # Minitest adapter. One call turns every oath matched by varar.config.json into
  # a generated Minitest::Test subclass — one class per oath file, one test
  # method per example. Mirrors varar-unittest.
  #
  #   # test/varar_test.rb
  #   require "varar/minitest"
  #   Varar::Minitest.generate_tests
  module Minitest
    VERSION = '0.11.0'

    module_function

    def generate_tests(namespace = Object, root: nil)
      root ||= File.dirname(caller_locations(1, 1).first.path)
      root = File.expand_path(root)
      cfg = Config.read_config(root)
      oaths = Runner.find_oaths(cfg.docs_include, cfg.docs_exclude, root)
      # The group VARAR_GROUP picked (ADR 0020). An undeclared group or a
      # missing selection file raises here, while the test file loads — before
      # any example runs.
      group = Runner.group_from_env
      selector = group && Runner.resolve_group(root, cfg, group, oaths.map { |p| Runner.rel_posix(p, root) })
      loaded = Runner.load_steps(cfg.steps, root, group: group)
      store = Runner.create_file_baseline_store(root)
      update = %w[1 true].include?(ENV.fetch('VARAR_UPDATE', nil))

      # Run results for the language server (ADR 0014). Minitest.after_run, not
      # at_exit: at_exit handlers run last-registered-first, so ours would fire
      # before Minitest's own — i.e. before a single test had run.
      results = Runner::Results.new(group: group)
      ::Minitest.after_run { results.flush_all(root) }

      # Drop baselines for oaths the config no longer discovers. Reconciliation is
      # per-oath and never sees a path that has gone, so the lock would otherwise
      # accumulate dead entries forever (#70). Once per run, keyed off the config
      # globs — which here IS the full set, since generate_tests always discovers
      # everything.
      Core::Drifts.prune_baselines(store, oaths.map { |p| Runner.rel_posix(p, root) }, update: update)

      workspace = project_workspace(oaths, root)

      # Every oath is planned whatever the group — diagnostics and drift cover
      # them all — and the group selects over the whole project at once, so a
      # selection file line that selects nothing raises before any example runs.
      planned = Runner.plan_oaths(oaths, root, loaded.registry, workspace, cfg.diagnostics)
      selection = Runner.selection(group, selector, planned)

      planned.each do |oath|
        pairs = Runner.examples_with_runs(oath.plan, loaded.contexts, Runner::RecordingReporter.new, root)
        klass = build_test_case(oath, pairs, store, update, results, workspace, selection)
        namespace.const_set("Var_#{identifier(oath.path)}", klass)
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

    def build_test_case(oath, pairs, store, update, results, workspace, selection)
      rel = oath.path
      source = oath.source
      plan = oath.plan
      referenced = referenced_sources(plan, workspace)

      klass = Class.new(::Minitest::Test)
      seen = Hash.new(0)
      pairs.each do |example, run|
        # The example's name (ADR 0017) — unique within the oath, but two names
        # can still collapse to one identifier, so number those.
        stem = identifier(example.name)
        idx = seen[stem]
        seen[stem] += 1
        method_name = idx.zero? ? "test_#{stem}" : "test_#{stem}_#{idx}"
        # Lines in THIS oath: a step a reference block spliced in from another
        # oath (ADR 0016) contributes none, since its line is not in this file.
        lines = example.steps.reject(&:doc_path).map { |step| step.match_span.start_line }.uniq
        # Outside the group the run picked (ADR 0020): Minitest's own skip, and
        # `skipped` in the run result — never run, never failed.
        unless selection.selected?(rel, example.key)
          klass.define_method(method_name) do
            results.record(rel, source, Core::ExampleResult.new(
                                          name: example.name, status: 'skipped', lines: lines
                                        ), referenced)
            skip(Runner.not_in_group_message(selection.group))
          end
          next
        end
        klass.define_method(method_name) do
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
          # failure — Minitest shows one error per test.
          if Minitest.var_diff_error?(e)
            raise ::Minitest::Assertion, "#{Runner.render_failure(e, source, rel)}#{Runner.release_failures_note(e)}"
          end

          raise Runner.with_release_failures(e)
        else
          results.record(rel, source, Core::ExampleResult.new(
                                        name: example.name, status: 'passed', lines: lines
                                      ), referenced)
        end
      end

      # A paragraph that became an example (#120) is named on stderr when the
      # baseline is rewritten — a notice, never a failure.
      notify = ->(line) { $stderr.write("#{line}\n") }
      Core::Drifts.reconcile_drift(store, rel, plan.doc, plan, update: update, notify: notify).each do |drift|
        message = Core::Diagnostics.drift_detected(drift.name, drift.span).message
        klass.define_method("test_var_drift_#{drift.line}") { raise ::Minitest::Assertion, message }
      end

      define_diagnostic_tests(klass, plan, rel)
      klass
    end

    # An authoring mistake (ambiguous step, broken reference) fails the run
    # rather than planning to nothing (ADR 0016). The method name keeps the
    # `varar:diagnostic:<code>` spelling every port shares — define_method takes
    # any string, and Minitest only needs the test_ prefix; the colon also keeps
    # it clear of every example method's identifier. Records no run result.
    def define_diagnostic_tests(klass, plan, rel)
      seen = Hash.new(0)
      Runner.diagnostic_failures(plan, rel).each do |diagnostic|
        stem = "test_#{diagnostic.name}_#{diagnostic.line}"
        idx = seen[stem]
        seen[stem] += 1
        method_name = idx.zero? ? stem : "#{stem}_#{idx}"
        klass.define_method(method_name) { raise ::Minitest::Assertion, diagnostic.message }
      end
    end

    # A markdown/return mismatch is a test failure (Minitest::Assertion); any
    # other exception propagates as an error.
    def var_diff_error?(error)
      error.is_a?(Core::CellMismatchError) ||
        error.is_a?(Core::ReturnShapeError) || error.is_a?(Core::UnexpectedPassError) ||
        error.is_a?(Core::ComparatorError)
    end

    # Project arbitrary text onto a valid identifier fragment.
    def identifier(text)
      ident = text.gsub(/\W+/, '_').gsub(/\A_+|_+\z/, '')
      ident = 'example' if ident.empty?
      ident = "_#{ident}" if ident.match?(/\A\d/)
      ident
    end
  end
end
