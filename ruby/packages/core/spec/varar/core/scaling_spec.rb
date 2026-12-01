# frozen_string_literal: true

require 'spec_helper'
require 'varar/core'

module Varar
  module Core
    # Parsing and planning an oath must cost time proportional to its length.
    # Taking each span by walking the source from its first character made both
    # quadratic, and nothing noticed until a 107-oath suite spent four minutes
    # loading (varar-dev/varar#130). Translated from
    # typescript/packages/core/tests/scaling.test.ts.
    #
    # The check never reads a number of milliseconds. It gives the same amount
    # of text to both sides — one long oath, and the same number of lines as
    # many short ones — and compares the CPU time each takes. Linear work costs
    # the two about the same; quadratic work costs the long oath COPIES times
    # more. Both sides run for about as long and allocate about as much, and
    # they are measured in turns, so a busy machine, the garbage collector and
    # the scheduler weigh on both alike; CPU time leaves out the time spent
    # waiting for a core. The bound sits between 1× and COPIES× with a factor
    # of three or more to spare on either side.
    ::RSpec.describe 'parsing and planning' do
      short_lines = 100
      copies = 16
      bound = 5
      rounds = 5

      def oath(lines)
        out = ['# Rules', '']
        lines.times do |i|
          out.push('', "## Rule #{i}", '') if (i % 20).zero?
          if i % 4 == 3
            out.push('', '| role | page | ok |', '|---|---|---|', "| r#{i} | p#{i} | yes |", '')
          else
            # Astral characters keep the UTF-16 bookkeeping on its slow path.
            out << "- A user with role r#{i} opens the page p#{i}. Then the title is visible 😀."
          end
        end
        "#{out.join("\n")}\n"
      end

      def cpu_seconds
        start = Process.clock_gettime(Process::CLOCK_PROCESS_CPUTIME_ID)
        yield
        Process.clock_gettime(Process::CLOCK_PROCESS_CPUTIME_ID) - start
      end

      it 'is linear in the length of the oath' do
        registry = ['a user with role {word} opens the page {word}', 'the title is visible 😀']
                   .each_with_index.reduce(Registries.create_registry) do |r, (expression, i)|
          Registries.add_step(r, expression: expression, expression_source_file: 'steps.rb',
                                 expression_source_line: i + 1, handler: ->(*) {})
        end
        run = lambda do |source|
          planned = Plan.plan(Parse.parse('rules.md', source), registry, Reference.empty_workspace)
          # Guard the test itself: the oath must be matching steps, not skipping them.
          expect(planned.examples).not_to be_empty
        end
        short = oath(short_lines)
        long = oath(short_lines * copies)
        many_short = -> { copies.times { run.call(short) } }
        one_long = -> { run.call(long) }

        # Warm up both before measuring either.
        many_short.call
        one_long.call
        short_s = Float::INFINITY
        long_s = Float::INFINITY
        rounds.times do
          short_s = [short_s, cpu_seconds(&many_short)].min
          long_s = [long_s, cpu_seconds(&one_long)].min
        end
        expect(long_s / short_s).to be < bound,
                                    "#{copies} oaths of #{short_lines} lines: #{short_s}s CPU; " \
                                    "one of #{short_lines * copies}: #{long_s}s CPU"
      end
    end
  end
end
