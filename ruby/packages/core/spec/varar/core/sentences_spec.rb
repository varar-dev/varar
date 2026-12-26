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
          terminator = ['.', '!', '?'].include?(ch) && !(ch == '.' && Sentences.inside_number_or_abbrev?(text, i))
          if terminator || Sentences.hard_break?(text, i)
            stop = if terminator then i + 1
                   elsif i.positive? && text[i - 1] == '\\' then i - 1
                   else i
                   end
            Sentences.push_segment(out, text, segment_start, stop, cp_to_u16)
            i += 1 if terminator
            i += 1 while i < n && [' ', "\t", "\n"].include?(text[i])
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
        '"""',
        "Anne's second agent\n   joins with the agent link.",
        "Two spaces  \nend a line. Back\\\nslash too\n\nand blank lines.",
        "A \"quoted\nline\" wraps.\t\n\tTabs 😀\nwrap too\\"
      ].each do |text|
        it "splits #{text.inspect} as the character-by-character splitter does" do
          expect(described_class.split_sentences(text)).to eq(CharByCharSentences.split_sentences(text))
        end
      end

      def texts(text)
        described_class.split_sentences(text).map(&:text)
      end

      it 'splits a paragraph on periods, question marks, exclamation marks' do
        expect(texts('First sentence. Second one? Third one!')).to eq(['First sentence.', 'Second one?', 'Third one!'])
      end

      it 'keeps offsets relative to the input text' do
        expect(described_class.split_sentences('Alpha. Beta.')).to eq(
          [
            Sentence.new(text: 'Alpha.', start_offset: 0, end_offset: 6,
                         offsets: [SentenceOffset.new(text_offset: 0, block_offset: 0)]),
            Sentence.new(text: 'Beta.', start_offset: 7, end_offset: 12,
                         offsets: [SentenceOffset.new(text_offset: 0, block_offset: 7)])
          ]
        )
      end

      it 'a soft line break is a space, not a boundary' do
        expect(texts("Anne's second agent\njoins with the agent link.")).to eq(
          ["Anne's second agent joins with the agent link."]
        )
      end

      it 'the spaces around a soft line break collapse with it' do
        expect(texts("A list item that\n   wraps here")).to eq(['A list item that wraps here'])
      end

      it 'maps sentence offsets past a soft line break back to the block text' do
        text = "Alpha beta\n  gamma."
        sentence = described_class.split_sentences(text).first
        expect(sentence.text).to eq('Alpha beta gamma.')
        gamma = sentence.text.index('gamma')
        from = described_class.block_offset(sentence, gamma)
        expect(text[from...described_class.block_offset(sentence, gamma + 5)]).to eq('gamma')
        # The space a line break became maps to where the line break starts.
        expect(described_class.block_offset(sentence, sentence.text.index(' gamma'))).to eq(text.index("\n"))
        expect(sentence.end_offset).to eq(text.length)
      end

      it 'a line ending in two spaces is a hard break, and a boundary' do
        expect(texts(%(Given I greet "world"  \nThen the greeting is "Hello, world!"))).to eq(
          ['Given I greet "world"', 'Then the greeting is "Hello, world!"']
        )
      end

      it 'a line ending in a backslash is a hard break; the backslash is not text' do
        text = "First line\\\nSecond line"
        result = described_class.split_sentences(text)
        expect(result.map(&:text)).to eq(['First line', 'Second line'])
        expect(result[1].start_offset).to eq(text.index('Second'))
      end

      it 'maps offsets past a soft line break in UTF-16 code units' do
        text = "😀 alpha\n  gamma."
        sentence = described_class.split_sentences(text).first
        expect(sentence.text).to eq('😀 alpha gamma.')
        # 😀 is two UTF-16 units: "gamma" starts at unit 10 in the sentence, 12 in the block.
        expect(described_class.block_offset(sentence, 10)).to eq(12)
      end
    end
  end
end
