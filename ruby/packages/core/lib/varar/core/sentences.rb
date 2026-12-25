# frozen_string_literal: true

module Varar
  module Core
    # One sentence of a block's text, as the matcher sees it. Port of
    # sentences.ts.
    #
    # A soft line break (a plain newline inside a paragraph, which Markdown
    # renders as a space) is not a boundary: the line break and the spaces
    # around it read as one space in +text+, so a step expression can span a
    # wrapped line. Only a hard line break ends a sentence (see
    # split_sentences). Because collapsing a line break changes the text's
    # length, +offsets+ maps a position in +text+ back to the block text: use
    # Sentences.block_offset. All offsets are UTF-16 code units.
    #
    # start_offset/end_offset: where the sentence starts and ends in the block
    # text. offsets: where each stretch of +text+ starts in the block text, in
    # order; the first is always (0, start_offset), and every soft line break
    # adds one after the space it became.
    Sentence = Data.define(:text, :start_offset, :end_offset, :offsets)
    SentenceOffset = Data.define(:text_offset, :block_offset)

    module Sentences
      ABBREVIATIONS = Set.new(['e.g.', 'i.e.', 'etc.', 'cf.', 'vs.']).freeze
      TERMINATOR = /[\n.!?]/
      QUOTE = /[`"]/
      # A soft line break and the spaces or tabs around it: one space in a
      # sentence.
      SOFT_BREAK = /[ \t]*\n[ \t]*/

      module_function

      # Splits a block's text into sentences on `.`, `!` and `?` (with the
      # guards below) and on hard line breaks: a line ending in a backslash or
      # in two or more spaces (CommonMark's hard line break), or followed by a
      # blank line. Any other newline is a soft line break and stays inside
      # the sentence. Terminators inside backtick spans and double-quoted
      # strings don't split; common abbreviations are non-breaking.
      #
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
          if (zone < zones.length && zones[zone].cover?(i)) || !boundary?(text, i)
            i += 1
            next
          end
          terminator = text[i] != "\n"
          # A terminator belongs to its sentence; a hard break's backslash is
          # markup.
          stop = if terminator then i + 1
                 elsif i.positive? && text[i - 1] == '\\' then i - 1
                 else i
                 end
          push_segment(out, text, segment_start, stop, cp_to_u16)
          i += 1 if terminator
          i += 1 while i < n && SPACE.include?(text[i])
          segment_start = i
        end

        push_segment(out, text, segment_start, n, cp_to_u16)
        out
      end

      SPACE = [' ', "\t", "\n"].freeze

      # Whether the terminator or newline at +i+ (outside any no-split zone)
      # ends a sentence.
      def boundary?(text, i)
        case text[i]
        when "\n" then hard_break?(text, i)
        when '.' then !inside_number_or_abbrev?(text, i)
        else true
        end
      end

      # A newline that ends a sentence: after a backslash, after two or more
      # spaces, or before a blank line (or the end of the text).
      def hard_break?(text, i)
        return false unless text[i] == "\n"
        return true if i.positive? && text[i - 1] == '\\'
        return true if i >= 2 && text[i - 1] == ' ' && text[i - 2] == ' '

        j = i + 1
        j += 1 while j < text.length && [' ', "\t"].include?(text[j])
        j >= text.length || text[j] == "\n"
      end

      # Where +text_offset+ (a position in sentence.text) is in the block text.
      def block_offset(sentence, text_offset)
        at = sentence.offsets.first || SentenceOffset.new(text_offset: 0, block_offset: sentence.start_offset)
        sentence.offsets.each do |o|
          break if o.text_offset > text_offset

          at = o
        end
        at.block_offset + (text_offset - at.text_offset)
      end

      # The text of a block-text range as a sentence reads it: soft line
      # breaks, and the spaces around them, as one space.
      def collapse_soft_breaks(text)
        text.gsub(SOFT_BREAK, ' ')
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
        start = start_cp + lead
        stop = start + stripped.length
        u16 = ->(cp) { cp_to_u16 ? cp_to_u16[cp] : cp }
        offsets = [SentenceOffset.new(text_offset: 0, block_offset: u16[start])]
        sentence = +''
        last = 0
        stripped.scan(SOFT_BREAK) do
          m = Regexp.last_match
          sentence << stripped[last...m.begin(0)] << ' '
          last = m.end(0)
          offsets << SentenceOffset.new(text_offset: Offsets.utf16_len(sentence), block_offset: u16[start + last])
        end
        sentence << stripped[last..]
        out << Sentence.new(text: sentence, start_offset: u16[start], end_offset: u16[stop], offsets: offsets)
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
