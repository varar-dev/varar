# frozen_string_literal: true

require 'spec_helper'
require 'varar/core'

module Varar
  module Core
    # A tiny in-memory BaselineStore for the reconcile tests.
    class MemoryStore
      attr_accessor :contents

      def initialize(initial = nil)
        @contents = initial
      end

      def read = @contents
      def write(contents) = (@contents = contents)
    end

    # Translated from drift.test.ts / test_drift.py. Drift has no conformance
    # golden (bundles carry no baseline), so it is proven by these unit tests.
    ::RSpec.describe Drifts do
      def noop = ->(*_args) {}

      def reg(with_step: true)
        r = Registries.create_registry
        if with_step
          r = Registries.add_step(r, expression: 'I withdraw {int}', expression_source_file: 'steps.rb',
                                     expression_source_line: 1, handler: noop, kind: 'stimulus')
        end
        r
      end

      def roman_reg(with_step: true)
        r = Registries.create_registry
        if with_step
          r = Registries.add_step(r, expression: 'a decimal and a roman number', expression_source_file: 'steps.rb',
                                     expression_source_line: 1, handler: noop, kind: 'sensor')
        end
        r
      end

      def plan_for(source, registry)
        doc = Parse.parse('w.md', source)
        [doc, Plan.plan(doc, registry, Reference.empty_workspace)]
      end

      def bare(drifts) = drifts.map { |d| [d.name, d.line] }

      it 'records one entry per example-producing paragraph' do
        doc, plan = plan_for('I withdraw 40.', reg)
        expect(described_class.live_examples(doc, plan)).to eq(['I withdraw 40'])
      end

      it 'does not record a never-matched paragraph' do
        doc, plan = plan_for('Just some prose.', reg)
        expect(described_class.live_examples(doc, plan)).to eq([])
      end

      it 'derive_oath_baseline records the live paragraph texts, and nothing else' do
        doc, plan = plan_for('I withdraw 40.', reg)
        expect(described_class.derive_oath_baseline(doc, plan)).to eq(OathBaseline.new(paragraphs: ['I withdraw 40']))
      end

      it 'no baseline means no drift' do
        doc, plan = plan_for('I withdraw 40.', reg)
        expect(described_class.detect_drift(nil, doc, plan)).to eq([])
      end

      it 'an unchanged oath and steps have no drift' do
        source = 'I withdraw 40.'
        doc, plan = plan_for(source, reg)
        baseline = described_class.derive_oath_baseline(doc, plan)
        expect(described_class.detect_drift(baseline, doc, plan)).to eq([])
      end

      it 'a renamed step drifts (matched by name)' do
        source = 'I withdraw 40.'
        doc, plan_with = plan_for(source, reg)
        baseline = described_class.derive_oath_baseline(doc, plan_with)
        _doc, plan_without = plan_for(source, reg(with_step: false))
        expect(bare(described_class.detect_drift(baseline, doc, plan_without))).to eq([['I withdraw 40', 1]])
      end

      it 'an in-place typo drifts (matched by line)' do
        before_doc, before_plan = plan_for('I withdraw 40.', reg)
        baseline = described_class.derive_oath_baseline(before_doc, before_plan)
        after_doc, after_plan = plan_for('I withdrraw 40.', reg)
        expect(bare(described_class.detect_drift(baseline, after_doc, after_plan))).to eq([['I withdraw 40', 1]])
      end

      it 'a deleted paragraph is not drift' do
        before_doc, before_plan = plan_for('I withdraw 40.', reg)
        baseline = described_class.derive_oath_baseline(before_doc, before_plan)
        after_doc, after_plan = plan_for('', reg)
        expect(described_class.detect_drift(baseline, after_doc, after_plan)).to eq([])
      end

      it 'moving and rewording a still-matching example does not drift' do
        before = "I withdraw 40.\n\nI withdraw 10."
        before_doc, before_plan = plan_for(before, reg)
        baseline = described_class.derive_oath_baseline(before_doc, before_plan)
        after_doc, after_plan = plan_for("I withdraw 11.\n\nI withdraw 40.", reg)
        expect(described_class.detect_drift(baseline, after_doc, after_plan)).to eq([])
      end

      it 'move + reword + prose on the old line does not false-positive' do
        before_doc, before_plan = plan_for('I withdraw 40.', reg)
        baseline = described_class.derive_oath_baseline(before_doc, before_plan)
        after_doc, after_plan = plan_for("Just some notes.\n\nI withdraw 41.", reg)
        expect(described_class.detect_drift(baseline, after_doc, after_plan)).to eq([])
      end

      it 'a paragraph rewritten past recognition is remove+add, not drift' do
        before_doc, before_plan = plan_for('I withdraw 40.', reg)
        baseline = described_class.derive_oath_baseline(before_doc, before_plan)
        after_doc, after_plan = plan_for('The branch closed years ago.', reg)
        expect(described_class.detect_drift(baseline, after_doc, after_plan)).to eq([])
      end

      roman = "Each row gives a decimal and a roman number:\n\n" \
              "| decimal | roman |\n| ------: | :---- |\n| 3 | III |\n| 9 | IX |\n"

      it 'header-bound table records its binding paragraph once' do
        doc, plan = plan_for(roman, roman_reg)
        expect(described_class.live_examples(doc, plan))
          .to eq(['Each row gives a decimal and a roman number:'])
      end

      it 'a header-bound binding paragraph that stops matching drifts' do
        doc, plan_with = plan_for(roman, roman_reg)
        baseline = described_class.derive_oath_baseline(doc, plan_with)
        _doc, plan_without = plan_for(roman, roman_reg(with_step: false))
        expect(bare(described_class.detect_drift(baseline, doc, plan_without)))
          .to eq([['Each row gives a decimal and a roman number:', 1]])
      end

      # ---- Merged examples keep per-paragraph drift granularity (ADR 0012, ADR 0022) ----

      def deposit_withdraw_reg(with_deposit: true)
        r = Registries.create_registry
        if with_deposit
          r = Registries.add_step(r, expression: 'I deposit {int}', expression_source_file: 'steps.rb',
                                     expression_source_line: 1, handler: noop, kind: 'stimulus')
        end
        Registries.add_step(r, expression: 'I withdraw {int}', expression_source_file: 'steps.rb',
                               expression_source_line: 2, handler: noop, kind: 'stimulus')
      end

      it 'two list items that merge into one example are each recorded as a live baseline entry' do
        source = "- I deposit 100.\n- I withdraw 40."
        doc, plan = plan_for(source, deposit_withdraw_reg)
        # One planned example (the two items merged), but two live entries.
        expect(plan.examples.length).to eq(1)
        expect(described_class.live_examples(doc, plan)).to eq(['I deposit 100', 'I withdraw 40'])
      end

      # ADR 0022: the baseline lists paragraphs, not examples, so it is the
      # same whether two paragraphs are one example or two.
      it 'two paragraphs that are two examples leave the same baseline as when they were one' do
        source = "I deposit 100.\n\nI withdraw 40."
        doc, plan = plan_for(source, deposit_withdraw_reg)
        expect(plan.examples.length).to eq(2)
        expect(described_class.live_examples(doc, plan)).to eq(['I deposit 100', 'I withdraw 40'])
      end

      it 'deleting one step def of a merged example drifts only the now-prose paragraph' do
        source = "I deposit 100.\n\nI withdraw 40."
        doc, plan_with = plan_for(source, deposit_withdraw_reg(with_deposit: true))
        baseline = described_class.derive_oath_baseline(doc, plan_with)
        # The deposit step is gone: its paragraph becomes prose, splitting the
        # example. The withdraw paragraph stays live; the deposit one drifts.
        _doc, plan_without = plan_for(source, deposit_withdraw_reg(with_deposit: false))
        expect(bare(described_class.detect_drift(baseline, doc, plan_without))).to eq([['I deposit 100', 1]])
      end

      it 'drift diagnostics are error severity' do
        source = 'I withdraw 40.'
        doc, plan_with = plan_for(source, reg)
        baseline = described_class.derive_oath_baseline(doc, plan_with)
        _doc, plan_without = plan_for(source, reg(with_step: false))
        diags = described_class.drift_diagnostics(described_class.detect_drift(baseline, doc, plan_without))
        expect(diags.length).to eq(1)
        expect(diags[0].severity).to eq('error')
        expect(diags[0].code).to eq('drift')
        expect(diags[0].message).to include('I withdraw 40')
      end

      it 'reconcile records on first run, then reports and preserves on drift' do
        source = 'I withdraw 40.'
        doc, plan_with = plan_for(source, reg)
        store = MemoryStore.new
        expect(described_class.reconcile_drift(store, 'w.md', doc, plan_with)).to eq([])
        before = store.contents
        _doc, plan_without = plan_for(source, reg(with_step: false))
        drift = described_class.reconcile_drift(store, 'w.md', doc, plan_without)
        expect(bare(drift)).to eq([['I withdraw 40', 1]])
        expect(store.contents).to eq(before)
      end

      it 'reconcile update mode accepts drift' do
        source = 'I withdraw 40.'
        doc, plan_with = plan_for(source, reg)
        store = MemoryStore.new
        described_class.reconcile_drift(store, 'w.md', doc, plan_with)
        _doc, plan_without = plan_for(source, reg(with_step: false))
        drift = described_class.reconcile_drift(store, 'w.md', doc, plan_without, update: true)
        expect(drift).to eq([])
        lock = described_class.parse_lock_file(store.contents)
        expect(lock.oaths['w.md'].paragraphs).to eq([])
      end

      it 'parse round-trips a valid lock' do
        lock = LockFile.new(
          version: 3,
          oaths: {
            'library.md' => OathBaseline.new(paragraphs: ['I check out', 'I return it', 'I check out']),
            'consumed.md' => OathBaseline.new(paragraphs: [])
          }
        )
        expect(described_class.parse_lock_file(described_class.stringify_lock_file(lock))).to eq(lock)
      end

      it 'stringify writes one paragraph per line, paths sorted, a bare path for none' do
        lock = LockFile.new(
          version: 3,
          oaths: {
            'zebra.md' => OathBaseline.new(paragraphs: ['I stripe', 'I gallop']),
            'alpha.md' => OathBaseline.new(paragraphs: [])
          }
        )
        expect(described_class.stringify_lock_file(lock))
          .to eq("#{Drifts::LOCK_HEADER}\nalpha.md\nzebra.md\tI stripe\nzebra.md\tI gallop\n")
      end

      it 'the lock header is exact' do
        expect(Drifts::LOCK_HEADER).to eq(
          '# varar.lock v3 — generated by Varar; commit it. See https://varar.dev/reference/examples/#drift-detection'
        )
      end

      it 'parse ignores blank and comment lines, and CRLF line endings' do
        text = "#{Drifts::LOCK_HEADER}\r\n\r\n# a note\r\nw.md\tI withdraw 40\r\n"
        expect(described_class.parse_lock_file(text))
          .to eq(LockFile.new(version: 3, oaths: { 'w.md' => OathBaseline.new(paragraphs: ['I withdraw 40']) }))
      end

      it 'parse rejects malformed input' do
        expect(described_class.parse_lock_file('not a lock')).to be_nil
        expect(described_class.parse_lock_file("w.md\tI withdraw 40\n")).to be_nil # no header
        expect(described_class.parse_lock_file("#{Drifts::LOCK_HEADER}\n\tI withdraw 40\n")).to be_nil # no path
        expect(described_class.parse_lock_file('{}')).to be_nil # JSON, but not a version 2 lock
        expect(described_class.parse_lock_file('{"version":1,"oaths":{}}')).to be_nil # old version-1 format
        expect(described_class.parse_lock_file('{"version":2,"specs":{}}')).to be_nil
        expect(described_class.parse_lock_file('{"version":2,"oaths":{"a.md":{}}}')).to be_nil
        expect(described_class.parse_lock_file('{"version":2')).to be_nil
      end

      # ADR 0017: a version 2 varar.lock.json still reads while a project
      # migrates. Only the names survive; sourceHash was never read and line
      # only broke ties.
      it 'parse reads a version 2 varar.lock.json as paragraph texts' do
        legacy = JSON.generate(
          {
            'version' => 2,
            'oaths' => {
              'w.md' => {
                'sourceHash' => 'fnv1a:1a2b3c4d',
                'examples' => [{ 'name' => 'I withdraw 40', 'line' => 1 }, { 'name' => 'I withdraw 10', 'line' => 3 }]
              }
            }
          }
        )
        expect(described_class.parse_lock_file(legacy))
          .to eq(LockFile.new(version: 3,
                              oaths: { 'w.md' => OathBaseline.new(paragraphs: ['I withdraw 40', 'I withdraw 10']) }))
      end

      # Without `line`, repeated paragraphs pair up by occurrence: the k-th
      # repeat in the lock is the k-th equally similar paragraph in the document,
      # so each one drifts at its own place instead of all at the first copy.
      it 'repeated paragraphs that stop matching each drift at their own occurrence' do
        source = "I withdraw 40.\n\n---\n\nI withdraw 40.\n\n---\n\nI withdraw 40."
        doc, plan_with = plan_for(source, reg)
        baseline = described_class.derive_oath_baseline(doc, plan_with)
        expect(baseline.paragraphs).to eq(['I withdraw 40', 'I withdraw 40', 'I withdraw 40'])
        _doc, plan_without = plan_for(source, reg(with_step: false))
        expect(bare(described_class.detect_drift(baseline, doc, plan_without)))
          .to eq([['I withdraw 40', 1], ['I withdraw 40', 5], ['I withdraw 40', 9]])
      end

      it 'a lock listing a paragraph more often than the document has it reuses the last copy' do
        doc, plan_without = plan_for('I withdraw 40.', reg(with_step: false))
        baseline = OathBaseline.new(paragraphs: ['I withdraw 40', 'I withdraw 40'])
        expect(bare(described_class.detect_drift(baseline, doc, plan_without)))
          .to eq([['I withdraw 40', 1], ['I withdraw 40', 1]])
      end

      # ---- Pruning baselines for oaths that no longer exist (#70) ----

      # A lock carrying two oaths, one of which the docs globs no longer match —
      # the state a deleted or moved .md leaves behind.
      def lock_with_stale_path
        source = 'I withdraw 40.'
        doc, plan = plan_for(source, reg)
        baseline = described_class.derive_oath_baseline(doc, plan)
        described_class.stringify_lock_file(
          LockFile.new(version: 3, oaths: { 'varar/w.md' => baseline, 'w.md' => baseline })
        )
      end

      it 'prune_lock_file keeps only the paths it is given' do
        lock = described_class.parse_lock_file(lock_with_stale_path)
        expect(described_class.prune_lock_file(lock, ['varar/w.md']).oaths.keys).to eq(['varar/w.md'])
      end

      it 'prune_lock_file is a no-op when every path is still live' do
        lock = described_class.parse_lock_file(lock_with_stale_path)
        expect(described_class.prune_lock_file(lock, ['varar/w.md', 'w.md'])).to eq(lock)
      end

      it 'prune reports stale paths without update, and does not write' do
        store = MemoryStore.new(lock_with_stale_path)
        before = store.contents
        expect(described_class.prune_baselines(store, ['varar/w.md'])).to eq(['w.md'])
        # Reporting is not deleting: nothing is removed behind the author's back.
        expect(store.contents).to eq(before)
      end

      it 'prune drops stale paths under update' do
        store = MemoryStore.new(lock_with_stale_path)
        expect(described_class.prune_baselines(store, ['varar/w.md'], update: true)).to eq(['w.md'])
        expect(described_class.parse_lock_file(store.contents).oaths.keys).to eq(['varar/w.md'])
      end

      it 'prune leaves a lock with no stale paths untouched' do
        store = MemoryStore.new(lock_with_stale_path)
        before = store.contents
        expect(described_class.prune_baselines(store, ['varar/w.md', 'w.md'], update: true)).to eq([])
        # Byte-identical, not merely equivalent — an unnecessary rewrite would
        # show up as a spurious diff in every consumer's working tree.
        expect(store.contents).to eq(before)
      end

      it 'prune is a no-op when there is no baseline yet' do
        store = MemoryStore.new(nil)
        expect(described_class.prune_baselines(store, ['varar/w.md'], update: true)).to eq([])
        expect(store.contents).to be_nil
      end

      # ---- Consumed sections (ADR 0016) are neither live nor drifted (#117) ----

      def market_reg(with_buy: true)
        r = Registries.add_step(Registries.create_registry, expression: 'the market is open',
                                                            expression_source_file: 'steps.rb',
                                                            expression_source_line: 1, handler: noop, kind: 'stimulus')
        if with_buy
          r = Registries.add_step(r, expression: 'I buy {int} shares', expression_source_file: 'steps.rb',
                                     expression_source_line: 2, handler: noop, kind: 'stimulus')
        end
        r
      end

      hoisted = "## The market\n\nNow the market is open.\n\n## Buying\n\n" \
                "[The market](#the-market)\n\nI buy 3 shares.\n"

      def plan_in_own_workspace(doc, registry) = Plan.plan(doc, registry, Reference.build_workspace([doc]))

      it 'hoisting setup into a same-file referenced section is not drift' do
        before_doc = Parse.parse('m.md', "## Buying\n\nNow the market is open. I buy 3 shares.\n")
        baseline = described_class.derive_oath_baseline(before_doc, plan_in_own_workspace(before_doc, market_reg))
        doc = Parse.parse('m.md', hoisted)
        # The old paragraph's closest match is now the consumed setup sentence:
        # it still runs, spliced in at the reference, so nothing drifted.
        expect(described_class.detect_drift(baseline, doc, plan_in_own_workspace(doc, market_reg))).to eq([])
      end

      it 'a consumed section is not recorded, as when the whole file is referenced' do
        doc = Parse.parse('m.md', hoisted)
        plan = plan_in_own_workspace(doc, market_reg)
        expect(plan.consumed.map { |s| hoisted[s.start_offset...s.end_offset] }).to eq(['Now the market is open.'])
        expect(described_class.live_examples(doc, plan)).to eq(['[The market](#the-market)', 'I buy 3 shares'])
      end

      it 'a paragraph outside the consumed section still drifts' do
        doc = Parse.parse('m.md', hoisted)
        baseline = described_class.derive_oath_baseline(doc, plan_in_own_workspace(doc, market_reg))
        drift = described_class.detect_drift(baseline, doc, plan_in_own_workspace(doc, market_reg(with_buy: false)))
        expect(bare(drift)).to eq([['I buy 3 shares', 9]])
      end

      # ---- New examples: the inverse of drift (#120) ----------------------------

      def sensor_reg(expression)
        Registries.add_step(Registries.create_registry, expression: expression, expression_source_file: 'steps.rb',
                                                        expression_source_line: 1, handler: noop, kind: 'sensor')
      end

      capture = "A buyer pays once. When the payment is captured, each owner is due their share.\n\n" \
                "Maya pays, and the payment should be captured.\n"
      intro = 'A buyer pays once. When the payment is captured, each owner is due their share'

      it 'a rename that turns explanation into an example reports it as new' do
        doc = Parse.parse('t.md', capture)
        before = Plan.plan(doc, sensor_reg('the payment should be captured'), Reference.empty_workspace)
        baseline = described_class.derive_oath_baseline(doc, before)
        expect(baseline.paragraphs).to eq(['Maya pays, and the payment should be captured'])
        # Renamed to read as a claim. The example itself no longer matches (that
        # is drift), and the intro paragraph now does — nobody edited it.
        after = Plan.plan(doc, sensor_reg('the payment is captured'), Reference.empty_workspace)
        expect(described_class.new_examples(baseline, doc, after)).to eq([NewExample.new(text: intro, line: 1)])
      end

      it 'an example the baseline already knows, even reworded, is not new' do
        doc, plan = plan_for('I withdraw 40.', reg)
        baseline = OathBaseline.new(paragraphs: ['I withdraw 41'])
        expect(described_class.new_examples(baseline, doc, plan)).to eq([])
      end

      it 'nothing is new on a first run, when there is no baseline' do
        doc, plan = plan_for('I withdraw 40.', reg)
        expect(described_class.new_examples(nil, doc, plan)).to eq([])
      end

      it 'the new-example notice names the oath, line and paragraph' do
        example = NewExample.new(text: 'When the payment is captured', line: 1)
        expect(described_class.new_example_notice('varar/t.md', example)).to eq(
          'varar: varar/t.md:1 became an example: "When the payment is captured" — ' \
          'if that sentence is explanation, reword it so it matches no step'
        )
      end

      it 'reconcile notifies each new example when it rewrites the baseline, and only then' do
        doc = Parse.parse('t.md', capture)
        store = MemoryStore.new
        notices = []
        notify = ->(line) { notices << line }
        before = Plan.plan(doc, sensor_reg('the payment should be captured'), Reference.empty_workspace)
        described_class.reconcile_drift(store, 't.md', doc, before, notify: notify)
        expect(notices).to eq([]) # first run: no baseline, nothing is "new"
        after = Plan.plan(doc, sensor_reg('the payment is captured'), Reference.empty_workspace)
        described_class.reconcile_drift(store, 't.md', doc, after, notify: notify)
        expect(notices).to eq([]) # drift stands, the baseline is kept: no notice
        described_class.reconcile_drift(store, 't.md', doc, after, update: true, notify: notify)
        expect(notices).to eq([described_class.new_example_notice('t.md', NewExample.new(text: intro, line: 1))])
      end
    end
  end
end
