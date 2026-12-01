# frozen_string_literal: true

require 'spec_helper'
require 'varar/core'

module Varar
  module Core
    # Translated from typescript/packages/core/tests/step-index.test.ts.
    ::RSpec.describe StepIndex do
      def registry_of(*expressions)
        expressions.each_with_index.reduce(Registries.create_registry) do |registry, (expression, i)|
          Registries.add_step(registry, expression: expression, expression_source_file: 'steps.rb',
                                        expression_source_line: i + 1, handler: ->(*) {})
        end
      end

      def keywords(expression)
        registry_of(expression).steps.first.scan.keywords
      end

      # Everything a hit says except the step registration itself, so a
      # failure prints something readable.
      def summary(sentence, registry, indexed:)
        index = indexed ? described_class.create(registry.steps) : nil
        Matcher.find_hits(sentence, registry, index).map do |h|
          [h.expression, h.match_start, h.match_end, h.args, h.param_spans]
        end
      end

      it 'a keyword is a literal word with literal text on both sides of it' do
        # `I` opens the match and `cukes` closes it: either could be the tail
        # or head of a longer word in the sentence. `have` cannot.
        expect(keywords('I have {int} cukes')).to eq(['have'])
        expect(keywords('the balance of {word} is {int} euros')).to eq(%w[balance of is])
      end

      it 'a word touching a parameter is not a keyword' do
        # `{int}kg` matches inside `5kg`, where the sentence's word is `5kg`.
        expect(keywords('it weighs {int}kg net today')).to eq(%w[weighs net])
      end

      it 'optional and alternative text is not a keyword, nor is the word it is attached to' do
        expect(keywords('I have {int} cucumber(s) in my belly')).to eq(%w[have in my])
        expect(keywords('I see a red/green light on the wall')).to eq(%w[see a light on the])
      end

      it 'an expression with no interior word has no keywords' do
        expect(keywords('logout')).to eq([])
        expect(keywords('{int} cukes')).to eq([])
        expect(keywords('{word} {word}')).to eq([])
      end

      it 'an escaped character is read as the literal it stands for' do
        # `\{` is a literal brace, so `x` has literal text on both sides.
        expect(keywords('set \\{ x \\} now')).to eq(['x'])
      end

      it 'files a step under the keyword fewest other steps share' do
        registry = registry_of('the user opens the page {word}', 'the user closes the page {word}', 'logout')
        index = described_class.create(registry.steps)
        expect(index.by_keyword).to eq('opens' => [0], 'closes' => [1])
        expect(index.unindexed).to eq([2])
      end

      it 'offers only steps sharing a word with the sentence, in registration order' do
        registry = registry_of('logout', 'the user opens the page {word}', 'the user closes the page {word}',
                               'the page {word} is open now')
        index = described_class.create(registry.steps)
        expect(index.candidates(registry.steps, 'Then the page home is open now.')).to eq([0, 3])
        expect(index.candidates(registry.steps, 'Nothing relevant here.')).to eq([0])
      end

      it 'offers a step only when the sentence has all of its keywords' do
        registry = registry_of('the zebra crosses the road {int} times')
        index = described_class.create(registry.steps)
        # Filed under one rare word; the sentence has it but not the others.
        expect(index.candidates(registry.steps, 'A zebra and a road.')).to eq([])
      end

      # The index must never change what matches. Every expression here pokes
      # at a way it could: a word glued to a parameter, an optional, an
      # alternation, an escape, case, non-ASCII words, an expression that is a
      # substring of a longer word, and expressions with no words at all.
      expressions = [
        'I have {int} cukes',
        'I have {int} cucumber(s) in my belly',
        'I have 5 cukes',
        'it weighs {int}kg net today',
        '{int}kg',
        'log in',
        'logout',
        'I see a red/green light on the wall',
        'the Balance is {int}',
        'the balance is {int}',
        'set \\{ x \\} now',
        'I greet {string} twice over',
        'the café serves {int} crêpes à la carte',
        'the price is {float} € per 😀 unit sold',
        '{word} likes {word}',
        'the book {emph} is on loan',
        'flight {airport} to {airport} is delayed',
        'a_b under_score c_d'
      ]
      sentences = [
        'Given I have 5 cukes.',
        'I have 5 cukes and I have 7 cucumbers in my belly',
        'I have 1 cucumber in my belly',
        'XI have 5 cukesY',
        'it weighs 5kg net today, about 12kg',
        'blog in here, then log in, then logout and logouts',
        'I see a red light on the wall',
        'I see a green light on the wall',
        'I see a blue light on the wall',
        'the Balance is 3 and the balance is 4',
        'THE BALANCE IS 5',
        'set { x } now',
        'I greet "you. and me" twice over',
        'the café serves 3 crêpes à la carte',
        'the cafe serves 3 crepes a la carte',
        'the price is 1.5 € per 😀 unit sold',
        'Anna likes Bob',
        'the book *Emma* is on loan',
        'flight LHR to CDG is delayed',
        'a_b under_score c_d',
        'have',
        '',
        '   '
      ]

      it 'finds the same hits with the index as by trying every step' do
        registry = Registries.define_parameter_type(Registries.create_registry, name: 'airport', regexp: '[A-Z]{3}')
        expressions.each_with_index do |expression, i|
          registry = Registries.add_step(registry, expression: expression, expression_source_file: 'steps.rb',
                                                   expression_source_line: i + 1, handler: ->(*) {})
        end
        total = 0
        sentences.each do |sentence|
          tried = summary(sentence, registry, indexed: false)
          expect(summary(sentence, registry, indexed: true)).to eq(tried), sentence
          total += tried.length
        end
        # Guard the test itself: the sentences must actually exercise the steps.
        expect(total).to be > sentences.length
      end

      # The scaling this exists for, counted rather than timed so it holds on a
      # busy machine: with hundreds of steps, a sentence is tried against the
      # few that share a word with it, not against all of them
      # (varar-dev/varar#130).
      it 'tries a sentence against a handful of steps however many are registered' do
        nouns = %w[invoice order user basket ledger account ticket report]
        verbs = ['is created with', 'receives', 'is charged', 'is refunded', 'shows', 'rejects']
        expressions = Array.new(600) do |i|
          "the #{nouns[i % nouns.length]} #{verbs[i % verbs.length]} {int} of kind#{i} for {string}"
        end
        registry = registry_of(*expressions)
        index = described_class.create(registry.steps)

        sentence = 'Given the report receives 3 of kind7 for "Anna".'
        expect(index.candidates(registry.steps, sentence)).to eq([7])
        expect(Matcher.find_hits(sentence, registry, index).map(&:expression)).to eq([expressions[7]])
        expect(index.candidates(registry.steps, 'Narration that matches nothing.')).to eq([])
      end
    end
  end
end
