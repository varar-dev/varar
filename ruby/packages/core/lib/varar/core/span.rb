# frozen_string_literal: true

module Varar
  module Core
    # A source span. Offsets and columns are **UTF-16 code units** (an astral
    # character like 😀 counts as 2), matching the goldens and LSP's default
    # position encoding. Lines/cols are 1-based.
    Span = Data.define(
      :start_offset, :end_offset,
      :start_line, :start_col,
      :end_line, :end_col
    )

    # Where a source's lines start and where its astral characters sit, found
    # in one pass so that every later position lookup is a binary search.
    # Walking the source from its first character for each span made parsing
    # quadratic in the length of the oath (varar-dev/varar#130).
    #
    # +line_starts+: the UTF-16 offset each line starts at; entry 0 is 0.
    # +astral_cps+: the code-point index of each astral character, ascending.
    # +astral_u16s+: the UTF-16 offset of each of those same characters.
    SourceIndex = Data.define(:source, :line_starts, :astral_cps, :astral_u16s)

    # UTF-16 offset conversion. Ruby strings are code-point indexed, so the
    # whole core converts to/from UTF-16 code units here (the single riskiest
    # part of the port — mirrors Python's span.py). Reused by the matcher and
    # by hash.rb.
    #
    # Anything taking more than a handful of positions from the same source
    # builds an +index+ once and uses the +_at+ functions; the others build a
    # throwaway index per call and suit a short string or a one-off lookup.
    module Offsets
      module_function

      # UTF-16 code-unit length of a string (astral chars count as 2). Not
      # `String#count` over the astral range: it expands the million-character
      # range on every call, which costs tens of milliseconds.
      def utf16_len(str)
        return str.length if str.ascii_only?

        str.each_char.sum { |ch| ch.ord > 0xFFFF ? 2 : 1 }
      end

      def index(source)
        return ascii_index(source) if source.ascii_only?

        line_starts = [0]
        astral_cps = []
        astral_u16s = []
        u16 = 0
        source.each_char.with_index do |ch, cp|
          if ch == "\n"
            line_starts << (u16 + 1)
          elsif ch.ord > 0xFFFF
            astral_cps << cp
            astral_u16s << u16
            u16 += 1
          end
          u16 += 1
        end
        SourceIndex.new(source: source, line_starts: line_starts.freeze, astral_cps: astral_cps.freeze,
                        astral_u16s: astral_u16s.freeze)
      end

      # No astral characters, and every character is one UTF-16 unit, so the
      # newlines can be found by a search instead of visiting each character.
      def ascii_index(source)
        line_starts = [0]
        pos = source.index("\n")
        while pos
          line_starts << (pos + 1)
          pos = source.index("\n", pos + 1)
        end
        SourceIndex.new(source: source, line_starts: line_starts.freeze, astral_cps: [].freeze,
                        astral_u16s: [].freeze)
      end

      # UTF-16 offset of the code-point index +cp_index+ (clamped to the
      # source).
      def utf16_offset_at(idx, cp_index)
        cp = cp_index.clamp(0, idx.source.length)
        cp + count_below(idx.astral_cps, cp)
      end

      # The code-point index at a UTF-16 offset. An offset between the two
      # halves of a surrogate pair rounds up past the character; one beyond
      # the end is the end.
      def cp_index_at(idx, u16)
        return 0 if u16 <= 0

        before = count_below(idx.astral_u16s, u16)
        cp = u16 - before
        cp += 1 if before.positive? && idx.astral_u16s[before - 1] + 1 == u16
        [cp, idx.source.length].min
      end

      # Slice the indexed source by UTF-16 offsets.
      def slice_at(idx, start_u16, end_u16)
        idx.source[cp_index_at(idx, start_u16)...cp_index_at(idx, end_u16)]
      end

      # 1-based [line, col] at a UTF-16 offset; col counts UTF-16 units and
      # resets to 1 after each newline (mirrors span.ts's lineCol). Rounds to a
      # character boundary first, as +cp_index_at+ does.
      def line_col_at(idx, offset_u16)
        u16 = utf16_offset_at(idx, cp_index_at(idx, offset_u16))
        line = count_below(idx.line_starts, u16 + 1)
        [line, u16 - idx.line_starts[line - 1] + 1]
      end

      # Build a Span from UTF-16 start/end offsets into the indexed source.
      def span_at(idx, start_u16, end_u16)
        start_line, start_col = line_col_at(idx, start_u16)
        end_line, end_col = line_col_at(idx, end_u16)
        Span.new(
          start_offset: start_u16, end_offset: end_u16,
          start_line: start_line, start_col: start_col,
          end_line: end_line, end_col: end_col
        )
      end

      # How many entries of the ascending +sorted+ are below +value+.
      def count_below(sorted, value)
        sorted.bsearch_index { |x| x >= value } || sorted.length
      end

      # UTF-16 offset of the code-point index `cp_index` in `source`.
      def to_utf16_offset(source, cp_index)
        utf16_len(source[0...cp_index])
      end

      # Inverse of to_utf16_offset: the code-point index at a UTF-16 offset.
      # An ASCII string's code points are its UTF-16 units (Ruby knows a
      # string is ASCII without looking at it again), so it needs no index.
      def cp_index_for_utf16(source, u16)
        return u16.clamp(0, source.length) if source.ascii_only?

        cp_index_at(index(source), u16)
      end

      # Slice `source` by UTF-16 offsets, returning the covered substring.
      def utf16_slice(source, start_u16, end_u16)
        source[cp_index_for_utf16(source, start_u16)...cp_index_for_utf16(source, end_u16)]
      end

      # 1-based [line, col] at a UTF-16 offset.
      def line_col(source, offset_u16)
        line_col_at(index(source), offset_u16)
      end

      # Build a Span from UTF-16 start/end offsets.
      def span_from_offsets(source, start_u16, end_u16)
        span_at(index(source), start_u16, end_u16)
      end
    end
  end
end
