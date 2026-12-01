# frozen_string_literal: true

require 'spec_helper'
require 'varar/core'

module Varar
  module Core
    ::RSpec.describe Scanner do
      # split_lines as it was before ASCII sources took a shortcut through
      # String#split (varar-dev/varar#130): visit every character.
      def char_by_char_lines(source)
        out = []
        start_u16 = 0
        current_u16 = 0
        start_cp = 0
        source.each_char.with_index do |ch, cp_i|
          if ch == "\n"
            out << Scanner::RawLine.new(text: source[start_cp...cp_i], start_offset: start_u16,
                                        end_offset: current_u16)
            start_u16 = current_u16 + 1
            start_cp = cp_i + 1
          end
          current_u16 += ch.ord > 0xFFFF ? 2 : 1
        end
        out << Scanner::RawLine.new(text: source[start_cp..] || '', start_offset: start_u16, end_offset: current_u16)
      end

      ['', "\n", "\n\n", 'one', "one\n", "one\ntwo", "a\r\nb\r\n", "\n\na\n\n\nb\n\n", "😀\nx😀\n"].each do |source|
        it "splits #{source.inspect} into the lines a character-by-character walk finds" do
          expect(described_class.split_lines(source)).to eq(char_by_char_lines(source))
        end
      end
    end
  end
end
