# frozen_string_literal: true

module Varar
  module Core
    # Split a block of plain text into sentences on . ! ? and \n, skipping
    # terminators inside backtick spans and double-quoted strings and treating
    # common abbreviations as non-breaking. All offsets are UTF-16 code units
    # into the block text. Port of sentences.ts.
    Sentence = Data.define(:text, :start_offset, :end_offset)

    module Sentences
      ABBREVIATIONS = Set.new(['e.g.', 'i.e.', 'etc.', 'cf.', 'vs.']).freeze
      TERMINATOR = /[\n.!?]/
      QUOTE = /[`"]/

      module_function

      # Jumps from one terminator to the next with a regexp search rather than
      # visiting every character: the rules are the same, but planning a large
      # project splits tens of thousands of blocks.
      def split_sentences(text)
        # An ASCII string's code points are its UTF-16 units.
        cp_to_u16 = text.ascii_only? ? nil : build_cp_to_u16(text)
        n = text.length
        out = []
        zones = no_split_zones(text)
        zone = 0

        i = 0
        segment_start = 0
        while i < n
          i = text.index(TERMINATOR, i)
          break if i.nil?

          zone += 1 while zone < zones.length && zones[zone].end < i
          if (zone < zones.length && zones[zone].cover?(i)) ||
             (text[i] == '.' && inside_number_or_abbrev?(text, i))
            i += 1
            next
          end
          stop = i + 1
          push_segment(out, text, segment_start, stop, cp_to_u16)
          i = stop
          i += 1 while i < n && [' ', "\n"].include?(text[i])
          segment_start = i
        end

        push_segment(out, text, segment_start, n, cp_to_u16)
        out
      end

      # Backtick spans and double-quoted strings, as ascending inclusive
      # ranges of code-point indexes: terminators inside them don't split. An
      # opening mark with no closing one ends the search — nothing after it
      # is protected.
      def no_split_zones(text)
        zones = []
        j = 0
        while (j = text.index(QUOTE, j))
          close = text.index(text[j], j + 1)
          break if close.nil?

          zones << (j..close)
          j = close + 1
        end
        zones
      end

      # cp_to_u16[cp_i] is the UTF-16 offset of text[cp_i].
      def build_cp_to_u16(text)
        result = Array.new(text.length + 1, 0)
        u16 = 0
        text.each_char.with_index do |ch, i|
          result[i] = u16
          u16 += ch.ord > 0xFFFF ? 2 : 1
        end
        result[text.length] = u16
        result
      end

      def inside_number_or_abbrev?(text, dot_pos)
        prev = dot_pos.positive? ? text[dot_pos - 1] : ''
        nxt = dot_pos + 1 < text.length ? text[dot_pos + 1] : ''
        return true if digit?(prev) && digit?(nxt)

        ABBREVIATIONS.each do |abbrev|
          start = [0, dot_pos + 1 - abbrev.length].max
          return true if text[start...(dot_pos + 1)] == abbrev
        end
        lower?(nxt)
      end

      def push_segment(out, text, start_cp, end_cp, cp_to_u16)
        return if end_cp <= start_cp

        raw = text[start_cp...end_cp]
        stripped = raw.strip
        return if stripped.empty?

        lead = raw.length - raw.lstrip.length
        trail = raw.length - raw.rstrip.length
        start = start_cp + lead
        stop = end_cp - trail
        out << Sentence.new(
          text: stripped,
          start_offset: cp_to_u16 ? cp_to_u16[start] : start,
          end_offset: cp_to_u16 ? cp_to_u16[stop] : stop
        )
      end

      def digit?(ch)
        !ch.empty? && ch.match?(/[0-9]/)
      end

      # Unicode-aware "is a lowercase letter": has case and is already lower.
      def lower?(ch)
        !ch.empty? && ch != ch.upcase && ch == ch.downcase
      end
    end
  end
end
