# frozen_string_literal: true

require 'spec_helper'
require 'varar/core'

module Varar
  module Core
    # The splitter as it was before it learned to jump between terminators
    # (varar-dev/varar#130): visit every character. The fast one must agree
    # with it on every input.
    module CharByCharSentences
      module_function

      def split_sentences(text)
        cp_to_u16 = Sentences.build_cp_to_u16(text)
        n = text.length
        out = []
        skip = Array.new(n, false)
        j = 0
        while j < n
          c = text[j]
          if ['`', '"'].include?(c)
            close = text.index(c, j + 1)
            break if close.nil?

            (j..close).each { |k| skip[k] = true }
            j = close + 1
            next
          end
          j += 1
        end
        i = 0
        segment_start = 0
        while i < n
          if skip[i]
            i += 1
            next
          end
          ch = text[i]
          if ["\n", '.', '!', '?'].include?(ch)
            if ch == '.' && Sentences.inside_number_or_abbrev?(text, i)
              i += 1
              next
            end
            stop = i + 1
            Sentences.push_segment(out, text, segment_start, stop, cp_to_u16)
            i = stop
            i += 1 while i < n && [' ', "\n"].include?(text[i])
            segment_start = i
            next
          end
          i += 1
        end
        Sentences.push_segment(out, text, segment_start, n, cp_to_u16)
        out
      end
    end

    ::RSpec.describe Sentences do
      [
        '',
        '   ',
        'One sentence without a terminator',
        'One. Two! Three? Four',
        "Line one\nline two\n\nline four.\n",
        'Pi is 3.14 and e.g. this, i.e. that, etc. and cf. this vs. that.',
        'A dot.lowercase continues. A dot.Upper splits.',
        'I greet "Hello, world! How are you?" twice. Then stop.',
        'Run `make check. now` then rest. Done!',
        'An "unclosed quote. With dots. Everywhere.',
        'Closed "a." then `unclosed tick. More. Text.',
        'Mixed "q1." and `t1.` and "q2!" end.',
        "Trailing spaces.   \n  Next line?   ",
        '😀 starts. Then 😀😀 middle. "Quoted 😀." End 😀',
        'Café crêpes à la carte. Ünïcödé! Fine.',
        '...',
        '. . .',
        '"""'
      ].each do |text|
        it "splits #{text.inspect} as the character-by-character splitter does" do
          expect(described_class.split_sentences(text)).to eq(CharByCharSentences.split_sentences(text))
        end
      end
    end
  end
end
