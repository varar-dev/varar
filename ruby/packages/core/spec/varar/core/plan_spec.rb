# frozen_string_literal: true

require 'spec_helper'
require 'varar/core'

module Varar
  module Core
    # Example boundaries (ADR 0012, ADR 0022). Conformance goldens pin the wire
    # shape; these unit tests pin the grouping rule directly: a matching
    # paragraph is an example, the items of a list are one example, a paragraph
    # straight after a table or doc string continues its example, and a
    # delimiter (heading, `---`, or a non-matching paragraph) always splits.
    ::RSpec.describe Plan do
      def noop = ->(*_args) {}

      def reg(*expressions)
        expressions.each_with_index.reduce(Registries.create_registry) do |r, (expression, i)|
          Registries.add_step(r, expression: expression, expression_source_file: 's.rb',
                                 expression_source_line: i + 1, handler: noop, kind: 'stimulus')
        end
      end

      def account_reg
        reg('I have {int} in my account', 'I withdraw {int}', 'I should have {int} left')
      end

      def plan_source(source, registry)
        described_class.plan(Parse.parse('m.md', source), registry, Reference.empty_workspace)
      end

      def step_texts(example)
        example.steps.map(&:text)
      end

      it 'makes consecutive matching paragraphs an example each' do
        source = "I have 100 in my account.\n\nI withdraw 40.\n\nI should have 60 left."
        result = plan_source(source, account_reg)
        expect(result.examples.map { |e| step_texts(e) })
          .to eq([['I have 100 in my account'], ['I withdraw 40'], ['I should have 60 left']])
        expect(result.examples.map(&:name))
          .to eq(['I have 100 in my account', 'I withdraw 40', 'I should have 60 left'])
      end

      it 'makes the items of a list the steps of one example' do
        source = "- I have 100 in my account.\n- I withdraw 40.\n- I should have 60 left."
        result = plan_source(source, account_reg)
        expect(result.examples.length).to eq(1)
        expect(step_texts(result.examples[0])).to eq(['I have 100 in my account', 'I withdraw 40',
                                                      'I should have 60 left'])
        # The key is the first matching item's text; with no heading, the name
        # is its first sentence.
        expect(result.examples[0].key).to eq('I have 100 in my account')
        expect(result.examples[0].name).to eq('I have 100 in my account')
      end

      it 'starts a new example at a list after a matching paragraph, and at a paragraph after a list' do
        source = "I have 100 in my account.\n\n- I withdraw 40.\n- I should have 60 left.\n\nI withdraw 40."
        result = plan_source(source, account_reg)
        expect(result.examples.map { |e| step_texts(e) })
          .to eq([['I have 100 in my account'], ['I withdraw 40', 'I should have 60 left'], ['I withdraw 40']])
      end

      it 'continues the example at a matching paragraph after a table or a doc string' do
        table = "I have 100 in my account.\n\n| a |\n| - |\n| 1 |\n\nI withdraw 40."
        fence = "I have 100 in my account.\n\n```\ntext\n```\n\nI withdraw 40."
        [table, fence].each do |source|
          result = plan_source(source, account_reg)
          expect(result.examples.map { |e| step_texts(e) }).to eq([['I have 100 in my account', 'I withdraw 40']])
        end
      end

      it 'continues the example only at the paragraph straight after a table' do
        source = "I have 100 in my account.\n\n| a |\n| - |\n| 1 |\n\nI withdraw 40.\n\nI should have 60 left."
        result = plan_source(source, account_reg)
        expect(result.examples.map { |e| step_texts(e) })
          .to eq([['I have 100 in my account', 'I withdraw 40'], ['I should have 60 left']])
      end

      # ---- Names (ADR 0017) ----

      def names(source)
        plan_source(source, account_reg).examples.map(&:name)
      end

      it 'keys an example by its whole first paragraph and names it by its only heading' do
        source = "# Withdrawing\n\nGiven I have 100 in my account. When I withdraw 40. Then I should have 60 left."
        example = plan_source(source, account_reg).examples[0]
        expect(example.key).to eq('Given I have 100 in my account. When I withdraw 40. Then I should have 60 left')
        expect(example.name).to eq('Withdrawing')
      end

      it 'names an example with no heading by the first sentence of its key' do
        example = plan_source('It was a dark night. I withdraw 40. Nobody was watching.', account_reg).examples[0]
        expect(example.key).to eq('It was a dark night. I withdraw 40. Nobody was watching')
        expect(example.name).to eq('It was a dark night')
      end

      it 'collapses hard line breaks inside the paragraph to single spaces in the key' do
        example = plan_source("I withdraw 40.\nI should have 60 left.", account_reg).examples[0]
        expect(example.key).to eq('I withdraw 40. I should have 60 left')
      end

      it 'names an example alone under its heading by the heading' do
        expect(names("# Bank\n\n## Withdrawing\n\nI withdraw 40.")).to eq(['Withdrawing'])
      end

      it 'names examples sharing a heading heading › first sentence' do
        expect(names("## Withdrawing\n\nI withdraw 40. I should have 60 left.\n\n---\n\nI withdraw 10."))
          .to eq(['Withdrawing › I withdraw 40', 'Withdrawing › I withdraw 10'])
      end

      it 'numbers names that are still equal, in document order' do
        expect(names("## Twice\n\nI withdraw 40.\n\n---\n\nI withdraw 40.\n\n---\n\nI withdraw 40."))
          .to eq(['Twice › I withdraw 40', 'Twice › I withdraw 40 (2)', 'Twice › I withdraw 40 (3)'])
        expect(names("I withdraw 40.\n\n---\n\nI withdraw 40.")).to eq(['I withdraw 40', 'I withdraw 40 (2)'])
      end

      it 'does not group the same heading text under different parents' do
        source = "# Cash\n\n## Withdrawing\n\nI withdraw 40.\n\n# Card\n\n## Withdrawing\n\nI withdraw 10."
        expect(names(source)).to eq(['Withdrawing', 'Withdrawing (2)'])
      end

      it 'splits on a thematic break (---) between matching paragraphs' do
        source = "I have 100 in my account.\n\n---\n\nI withdraw 40."
        result = plan_source(source, account_reg)
        expect(result.examples.map { |e| step_texts(e) }).to eq([['I have 100 in my account'], ['I withdraw 40']])
      end

      it 'splits on a heading between matching paragraphs' do
        source = "I have 100 in my account.\n\n## Next\n\nI withdraw 40."
        result = plan_source(source, account_reg)
        expect(result.examples.length).to eq(2)
        expect(result.examples[1].scope_stack).to eq(['Next'])
      end

      it 'splits when a non-matching paragraph (prose) sits between matching paragraphs' do
        source = "I have 100 in my account.\n\nJust explaining what happens next.\n\nI withdraw 40."
        result = plan_source(source, account_reg)
        expect(result.examples.map { |e| step_texts(e) }).to eq([['I have 100 in my account'], ['I withdraw 40']])
      end

      it 'does not merge leading and trailing prose into an example' do
        source = "A preamble that matches nothing.\n\nI withdraw 40.\n\nA closing remark."
        result = plan_source(source, account_reg)
        expect(result.examples.length).to eq(1)
        expect(step_texts(result.examples[0])).to eq(['I withdraw 40'])
      end

      it 'merges consecutive list items into one example (a bulleted scenario)' do
        source = "# Bullets\n\n- Given I have 100 in my account\n- When I withdraw 40"
        result = plan_source(source, account_reg)
        expect(result.examples.length).to eq(1)
        expect(step_texts(result.examples[0])).to eq(['I have 100 in my account', 'I withdraw 40'])
      end

      # An example a reference block opens belongs to the referring document
      # (ADR 0016): its span is the reference block, its headings are this
      # document's, and only its steps come from the section it links to.
      it 'places an example opened by a reference block in the referring document' do
        shared = Parse.parse('shared.md', "# Shared\n\n## Setup\n\nI have 100 in my account.\n")
        source = "# Fees\n\n## Overdraft\n\n[Setup](./shared.md#setup)\n\nI withdraw 40.\n"
        doc = Parse.parse('fees.md', source)
        # About references: the example needs no sensor.
        plan = described_class.plan(doc, account_reg, Reference.build_workspace([shared, doc]),
                                    { 'example-without-sensor' => 'off' })
        expect(plan.diagnostics).to be_empty
        expect(plan.examples.length).to eq(1)
        example = plan.examples[0]
        expect(step_texts(example)).to eq(['I have 100 in my account', 'I withdraw 40'])
        expect(example.scope_stack).to eq(%w[Fees Overdraft])
        expect(source[example.span.start_offset...example.span.end_offset])
          .to eq("[Setup](./shared.md#setup)\n\nI withdraw 40.")
      end

      it 'ends an example that is nothing but a reference at the reference block' do
        shared = Parse.parse('shared.md', "# Shared\n\n## Setup\n\nI have 100 in my account.\n")
        source = "# Fees\n\n## Overdraft\n\n[Setup](./shared.md#setup)\n"
        doc = Parse.parse('fees.md', source)
        plan = described_class.plan(doc, account_reg, Reference.build_workspace([shared, doc]))
        example = plan.examples[0]
        # Keyed by the spliced paragraph (nothing of its own follows), named by
        # this document's heading.
        expect(example.key).to eq('I have 100 in my account')
        expect(example.name).to eq('Overdraft')
        expect(example.scope_stack).to eq(%w[Fees Overdraft])
        expect(source[example.span.start_offset...example.span.end_offset]).to eq('[Setup](./shared.md#setup)')
        expect(example.steps.map(&:doc_path)).to eq(['shared.md'])
      end

      it 'drops an ambiguous candidate: a diagnostic, not an example' do
        r = Registries.create_registry
        r = Registries.add_step(r, expression: 'I have {int} cukes', expression_source_file: 'a.rb',
                                   expression_source_line: 3, handler: noop, kind: 'stimulus')
        r = Registries.add_step(r, expression: 'I have {int} {word}', expression_source_file: 'a.rb',
                                   expression_source_line: 8, handler: noop, kind: 'stimulus')
        result = plan_source("# Ambig\n\nGiven I have 5 cukes", r)
        expect(result.diagnostics.length).to eq(1)
        expect(result.diagnostics[0].code).to eq('ambiguous-match')
        expect(result.examples).to be_empty
      end

      # A reference whose anchor names two headings in the target could mean
      # either section: one ambiguous-anchor diagnostic, no splice, and no
      # reference-empty on top of it (ADR 0016).
      it 'reports a reference whose anchor names two headings as ambiguous-anchor' do
        shared = Parse.parse('shared.md',
                             "## Funded\n\nI have 100 in my account.\n\n## Funded\n\nI have 5 in my account.")
        main = Parse.parse('m.md', "[Funded](./shared.md#funded)\n\nI withdraw 40.")
        result = described_class.plan(main, account_reg, Reference.build_workspace([shared, main]))
        expect(result.diagnostics.map(&:code)).to eq(['ambiguous-anchor'])
        expect(result.diagnostics[0].message).to eq(
          %(Reference to "Funded" is ambiguous: "shared.md" has 2 headings with the anchor "#funded" ) +
          "(lines 1, 5).\nRename the headings so each has an anchor of its own."
        )
        expect(result.examples.map { |ex| step_texts(ex) }).to eq([['I withdraw 40']])
      end

      it 'reports an oath that plans no example once, at its first heading (#220)' do
        result = plan_source("Opening prose.\n\n# Prose\n\nI have 5 cukes in my belly.", Registries.create_registry)
        expect(result.diagnostics.length).to eq(1)
        diagnostic = result.diagnostics[0]
        expect([diagnostic.code, diagnostic.severity]).to eq(%w[oath-without-examples error])
        expect(diagnostic.message).to eq(
          'This oath has no example: no sentence in it matches a step. Write the steps, ' \
          'or leave the file out of the `docs` globs in varar.config.json.'
        )
        expect([diagnostic.span.start_line, diagnostic.span.start_col, diagnostic.span.end_line]).to eq([3, 1, 3])
      end

      it 'reports an oath with no heading at its first paragraph, an empty one at its start' do
        at = lambda do |source|
          plan_source(source, Registries.create_registry).diagnostics.map do |d|
            [d.code, d.span.start_line, d.span.end_offset]
          end
        end
        expect(at.call("\nJust prose.")).to eq([['oath-without-examples', 2, 12]])
        expect(at.call('')).to eq([['oath-without-examples', 1, 0]])
      end

      # #220: an example in which every step is a stimulus checks nothing but
      # that its steps don't throw.
      describe 'an example without a sensor' do
        def bank
          [
            ['{word} deposits {int}', 'stimulus'], ['{word} withdraws {int}', 'stimulus'],
            ["{word}'s balance is {int}", 'sensor'], ['{word} closes the account', nil],
            ['debtor owes creditor', 'sensor'], ['debtor pays creditor', 'stimulus']
          ].reduce(Registries.create_registry) do |r, (expression, kind)|
            Registries.add_step(r, expression: expression, expression_source_file: 'bank.steps.rb',
                                   expression_source_line: 1, handler: noop, kind: kind)
          end
        end

        def plan_bank(source, levels = nil, registry = bank)
          doc = Parse.parse('bank.md', source)
          return described_class.plan(doc, registry, Reference.empty_workspace) if levels.nil?

          described_class.plan(doc, registry, Reference.empty_workspace, levels)
        end

        def without_sensor(source, levels = nil, registry = bank)
          plan_bank(source, levels, registry).diagnostics.select { |d| d.code == 'example-without-sensor' }
        end

        it 'is a warning over the whole example' do
          found = without_sensor("# Bank\n\nAlice deposits 100.\nAlice withdraws 30.\n")
          expect(found.length).to eq(1)
          expect([found[0].severity, found[0].code]).to eq(%w[warning example-without-sensor])
          expect(found[0].message).to eq(
            "This example has no sensor, so it checks nothing but that its steps don't throw. " \
            'Write a sensor for the outcome it describes.'
          )
          span = found[0].span
          expect([span.start_line, span.start_col, span.end_line, span.end_col]).to eq([3, 1, 4, 20])
        end

        it 'follows the level: off reports nothing, warn a warning, error an error' do
          source = "Alice deposits 100.\n"
          at = ->(level) { without_sensor(source, { 'example-without-sensor' => level }).map(&:severity) }
          expect(at.call('off')).to eq([])
          expect(at.call('warn')).to eq(['warning'])
          expect(at.call('error')).to eq(['error'])
          expect(without_sensor(source, {}).map(&:severity)).to eq(['warning'])
        end

        it 'is not reported for an example with a sensor, wherever the sensor sits' do
          expect(without_sensor("Alice deposits 100.\nAlice's balance is 70.\n")).to eq([])
          expect(without_sensor("Alice's balance is 70.\nAlice deposits 100.\n")).to eq([])
        end

        it 'is reported for each such example on its own, in document order' do
          source = "Alice deposits 100.\n\n---\n\nBob deposits 5.\nBob's balance is 70.\n\n---\n\n" \
                   "Carol withdraws 1.\n"
          expect(without_sensor(source).map { |d| d.span.start_line }).to eq([1, 10])
        end

        it 'is not reported for an expected-to-fail example: its failure is the outcome' do
          expect(without_sensor("Alice withdraws 30.\n\n```error\nInsufficient funds\n```\n")).to eq([])
        end

        # A step registered without a role settles nothing either way.
        it 'is not reported for an example holding a step with no role' do
          expect(without_sensor("Alice deposits 100.\nAlice closes the account.\n")).to eq([])
        end

        # The ambiguous sentence is not planned, and it may be the sensor.
        it 'is not reported while the oath has an error, at any level' do
          registry = Registries.add_step(bank, expression: "Alice's balance is 70",
                                               expression_source_file: 'more.steps.rb',
                                               expression_source_line: 1, handler: noop, kind: 'sensor')
          source = "Alice deposits 100.\nAlice's balance is 70.\n\n---\n\nBob deposits 5.\n"
          result = plan_bank(source, { 'example-without-sensor' => 'error' }, registry)
          expect(result.diagnostics.map(&:code)).to eq(['ambiguous-match'])
        end

        it 'is reported after every other diagnostic of the oath' do
          result = plan_bank("- Alice deposits 100.\n\n<!-- @slow -->\n- Alice withdraws 30.\n")
          expect(result.diagnostics.map(&:code)).to eq(%w[tag-merges-into-example example-without-sensor])
        end

        it 'is reported once for a header-bound table, at its binding paragraph' do
          table = "\n\n| debtor | creditor |\n| --- | --- |\n| Alice | Bob |\n| Bob | Carol |\n"
          expect(without_sensor("debtor owes creditor#{table}")).to eq([])
          spans = without_sensor("debtor pays creditor#{table}").map do |d|
            [d.span.start_line, d.span.start_col, d.span.end_line, d.span.end_col]
          end
          expect(spans).to eq([[1, 1, 1, 21]])
        end

        it 'counts a sensor that a reference splices in for the example it joins' do
          registry = [['{word} borrows {string}', 'stimulus'], ['She owes {string}', 'sensor']]
                     .reduce(Registries.create_registry) do |r, (expression, kind)|
            Registries.add_step(r, expression: expression, expression_source_file: 'fees.steps.rb',
                                   expression_source_line: 1, handler: noop, kind: kind)
          end
          docs = [
            Parse.parse('varar/fees.md', "# Fees\n\nMaya borrows \"Emma\".\n\n[Owing](./owing.md)\n"),
            Parse.parse('varar/owing.md', "# Owing\n\nShe owes \"£2.50\".\n")
          ]
          result = described_class.plan(docs[0], registry, Reference.build_workspace(docs))
          expect(result.examples[0].steps.map { |s| s.step_def.kind }).to eq(%w[stimulus sensor])
          expect(result.diagnostics).to eq([])
        end
      end
    end
  end
end
