# frozen_string_literal: true

require 'cucumber/cucumber_expressions/ast'
require 'cucumber/cucumber_expressions/cucumber_expression_parser'

module Varar
  module Core
    # What the matcher needs from a step expression, derived once when the
    # step is registered rather than once per sentence it is tried against.
    #
    # +pattern+: the expression's regexp without its `^…$` anchors, so it
    # finds the expression anywhere in a sentence.
    # +keywords+: words every sentence matching this expression must contain
    # as whole words — see StepIndex.keywords_of. Empty when the expression
    # guarantees none.
    StepScan = Data.define(:pattern, :keywords)

    # Which steps can possibly match a sentence, answered from the words in
    # it. Without this every step's pattern runs against every sentence, and
    # matching a project costs sentences × steps; with it, a sentence only pays
    # for the steps that share a word with it (varar-dev/varar#130).
    #
    # It is an optimisation and nothing else: the candidates it returns are a
    # superset of the steps that match, in registration order, so the matcher
    # finds exactly the hits it would find by trying them all. Port of
    # step-index.ts.
    #
    # +by_keyword+: step positions (indexes into the registry's steps), each
    # filed under the one keyword of its expression that fewest other steps
    # share. +unindexed+: steps whose expression guarantees no word — always
    # candidates.
    StepIndex = Data.define(:by_keyword, :unindexed) do
      # Positions of the steps worth trying against +sentence+, in
      # registration order — the order the matcher reports hits in, which
      # decides how ties read in an ambiguity diagnostic.
      def candidates(steps, sentence)
        words = Set.new(sentence.scan(StepIndex::WORD))
        found = unindexed.dup
        words.each do |word|
          by_keyword.fetch(word, []).each do |position|
            # Filed under one keyword, but a match needs all of them.
            found << position if steps[position].scan.keywords.all? { |k| words.include?(k) }
          end
        end
        found.sort
      end
    end

    class StepIndex
      WORD = /[\p{L}\p{N}_]+/

      class << self
        def step_scan(expression, compiled)
          # cucumber-expressions anchors its regexp (`^…$`); strip the anchors
          # to scan for the expression inside a longer sentence.
          regexp = compiled.regexp
          source = regexp.source
          source = source[1..] if source.start_with?('^')
          source = source[0...-1] if source.end_with?('$')
          StepScan.new(pattern: Regexp.new(source, regexp.options), keywords: keywords_of(expression).freeze)
        end

        # The words of an expression's literal text that any matching sentence
        # must contain *as whole words*, so that looking a sentence's own words
        # up finds the expression.
        #
        # Only top-level text counts: an optional `(s)` may be absent, an
        # alternation `a/b` is one of several. And only a word with literal
        # text on both sides of it: the neighbours are then part of every
        # match, so the word is delimited in the sentence exactly as it is in
        # the expression. A word at either end of a literal run touches a
        # parameter, a group, or the edge of the match, and can be glued to
        # more word characters there — `{int}kg` matches inside `5kg`, and
        # `log in` matches inside `blog in`. Such an expression is still found,
        # through another of its words or by being tried against every
        # sentence.
        def keywords_of(expression)
          ast = Cucumber::CucumberExpressions::CucumberExpressionParser.new.parse(expression)
          keywords = []
          run = +''
          flush = lambda do
            run.scan(WORD) do
              m = Regexp.last_match
              interior = m.begin(0).positive? && m.end(0) < run.length
              keywords << m[0] if interior && !keywords.include?(m[0])
            end
            run = +''
          end
          ast.nodes.each do |node|
            # `text` is the literal as it must appear in a sentence (escapes
            # resolved) — the same string the expression's regexp is built
            # from.
            if node.type == Cucumber::CucumberExpressions::NodeType::TEXT
              run << node.text
            else
              flush.call
            end
          end
          flush.call
          keywords
        end

        def create(steps)
          frequency = Hash.new(0)
          steps.each { |step| step.scan.keywords.each { |k| frequency[k] += 1 } }
          by_keyword = {}
          unindexed = []
          steps.each_with_index do |step, position|
            # File the step under its rarest keyword (the first of them on a
            # tie), so a common word like `the` does not make it a candidate
            # for every sentence.
            rarest = step.scan.keywords.min_by.with_index { |k, i| [frequency[k], i] }
            if rarest.nil?
              unindexed << position
            else
              (by_keyword[rarest] ||= []) << position
            end
          end
          new(by_keyword: by_keyword.transform_values(&:freeze).freeze, unindexed: unindexed.freeze)
        end
      end
    end
  end
end
