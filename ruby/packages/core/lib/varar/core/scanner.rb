# frozen_string_literal: true

require 'varar/core/span'
require 'varar/core/ast'
require 'varar/core/table_cells'

module Varar
  module Core
    # Markdown block scanner. Port of scanner.ts. All offsets count UTF-16
    # code units; split_lines advances by utf16_len(line) + 1 per newline, and
    # code-point indices from String#index are converted to UTF-16 before use.
    module Scanner
      RawLine = Data.define(:text, :start_offset, :end_offset)

      # Regexes — verbatim ports of the TS constants (`#` escaped as `\#` so
      # Ruby does not read `#{...}` as interpolation).
      THEMATIC_RE = /^\s*([-*_])(\s*\1){2,}\s*$/
      UL_RE = /^(\s*)([-*+])\s+(.*)$/
      OL_RE = /^(\s*)(\d+)([.)])\s+(.*)$/
      BQ_RE = /^>\s?(.*)$/
      FENCE_RE = /^(`{3,})\s*(\S*)\s*$/
      ROW_RE = /^\|(.+)\|\s*$/
      DELIM_RE = /^ {0,3}\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
      HEADER_ROW_RE = /^ {0,3}\S/
      HEADING_RE = /^(\#{1,6})\s+(.*?)(?:\s+\#+)?\s*$/
      PARA_HEADING_RE = /^\#{1,6}\s+/
      # ADR 0020: an HTML comment block, as CommonMark has it — it opens on a
      # line starting with `<!--` (up to three spaces in), may interrupt a
      # paragraph, and ends on the line holding `-->` (the end of the source
      # when none does).
      COMMENT_RE = /\A {0,3}<!--/

      module_function

      # Scan +source+ into an immutable Array of Block nodes. +idx+ is the
      # source's Offsets.index, built here unless the caller already has one.
      def scan(source, plugins = [], idx = Offsets.index(source))
        blocks = []
        lines = split_lines(source)

        i = 0
        while i < lines.length
          line = lines[i]
          if line.text.strip.empty?
            i += 1
            next
          end

          matched = run_plugins(idx, lines, i, plugins)
          if matched
            blocks << matched[0]
            i = matched[1]
            next
          end

          fence_result = try_fence(idx, lines, i)
          if fence_result
            blocks << fence_result[0]
            i = fence_result[1]
            next
          end

          comment_result = try_comment(idx, lines, i)
          if comment_result
            blocks << comment_result[0]
            i = comment_result[1]
            next
          end

          table_result = try_table(idx, lines, i)
          if table_result
            blocks << table_result[0]
            i = table_result[1]
            next
          end

          thematic = try_thematic(idx, line)
          if thematic
            blocks << thematic
            i += 1
            next
          end

          bq_result = try_blockquote(idx, lines, i)
          if bq_result
            blocks << bq_result[0]
            i = bq_result[1]
            next
          end

          heading = try_heading(idx, line)
          if heading
            blocks << heading
            i += 1
            next
          end

          list_item = try_list_item(idx, line)
          if list_item
            blocks << list_item
            i += 1
            next
          end

          paragraph, next_i = consume_paragraph(idx, lines, i, plugins)
          blocks << (image_of(idx, paragraph) || paragraph)
          i = next_i
        end

        blocks
      end

      # ADR 0023: a paragraph that is nothing but one image. The destination
      # has no whitespace or parentheses (or sits in `<…>`); the optional title
      # is in double or single quotes. A paragraph with anything else in it
      # stays a paragraph.
      IMAGE_RE = /\A!\[([^\]]*)\]\(\s*(<[^<>]*>|[^\s()<>]+)(?:\s+(?:"([^"]*)"|'([^']*)'))?\s*\)\z/

      def image_of(idx, paragraph)
        return nil unless paragraph.is_a?(Paragraph)

        text = paragraph.text.strip
        m = IMAGE_RE.match(text)
        return nil if m.nil?

        alt = m[1]
        written = m[2]
        bracketed = written.start_with?('<')
        target = bracketed ? written[1...-1] : written
        # `![` + alt + `](` come before the destination, so a search from there
        # cannot land on the same text inside the alt. Offsets are UTF-16 units.
        before = paragraph.text[0...paragraph.text.index(text)] + text[0...text.index(written, alt.length + 4)]
        start = paragraph.span.start_offset + Offsets.utf16_len(before) + (bracketed ? 1 : 0)
        Image.new(span: paragraph.span, alt: alt, target: target,
                  target_span: Offsets.span_at(idx, start, start + Offsets.utf16_len(target)),
                  title: m[3] || m[4])
      end

      def run_plugins(idx, lines, start_idx, plugins)
        plugins.each do |p|
          r = p.try_scan(source: idx.source, lines: lines, start_idx: start_idx)
          return r if r
        end
        nil
      end

      # Split +source+ into RawLines with UTF-16 start/end offsets.
      def split_lines(source)
        return split_ascii_lines(source) if source.ascii_only?

        out = []
        start_u16 = 0
        current_u16 = 0
        start_cp = 0

        source.each_char.with_index do |ch, cp_i|
          if ch == "\n"
            out << RawLine.new(text: source[start_cp...cp_i], start_offset: start_u16, end_offset: current_u16)
            start_u16 = current_u16 + 1 # '\n' is BMP → 1 UTF-16 unit
            start_cp = cp_i + 1
          end
          current_u16 += ch.ord > 0xFFFF ? 2 : 1
        end

        out << RawLine.new(text: source[start_cp..] || '', start_offset: start_u16, end_offset: current_u16)
        out
      end

      # split_lines for a source whose characters are each one UTF-16 unit:
      # String#split finds the newlines without visiting every character from
      # Ruby. A source with no newline (even an empty one) is one line.
      def split_ascii_lines(source)
        texts = source.split("\n", -1)
        texts = [''] if texts.empty?
        start = 0
        texts.map do |text|
          line = RawLine.new(text: text, start_offset: start, end_offset: start + text.length)
          start += text.length + 1
          line
        end
      end

      def try_thematic(idx, line)
        return nil unless THEMATIC_RE.match?(line.text)

        ThematicBreak.new(span: Offsets.span_at(idx, line.start_offset, line.end_offset))
      end

      def try_heading(idx, line)
        m = HEADING_RE.match(line.text)
        return nil unless m

        Heading.new(
          level: m[1].length,
          text: (m[2] || '').strip,
          span: Offsets.span_at(idx, line.start_offset, line.end_offset)
        )
      end

      def try_list_item(idx, line)
        if (ul = UL_RE.match(line.text))
          text = ul[3] || ''
          marker_start = line.start_offset + Offsets.utf16_len(ul[1] || '')
          marker_end = marker_start + Offsets.utf16_len(ul[2] || '')
          cp_idx = line.text.index(text)
          text_start = line.start_offset + Offsets.to_utf16_offset(line.text, cp_idx)
          return ListItem.new(
            text: text,
            span: Offsets.span_at(idx, line.start_offset, line.end_offset),
            segment_map: [SegmentOffset.new(text_offset: 0, source_offset: text_start)],
            ordered: false,
            marker_span: Offsets.span_at(idx, marker_start, marker_end)
          )
        end

        if (ol = OL_RE.match(line.text))
          text = ol[4] || ''
          marker_start = line.start_offset + Offsets.utf16_len(ol[1] || '')
          marker_end = marker_start + Offsets.utf16_len(ol[2] || '') + Offsets.utf16_len(ol[3] || '')
          cp_idx = line.text.index(text)
          text_start = line.start_offset + Offsets.to_utf16_offset(line.text, cp_idx)
          return ListItem.new(
            text: text,
            span: Offsets.span_at(idx, line.start_offset, line.end_offset),
            segment_map: [SegmentOffset.new(text_offset: 0, source_offset: text_start)],
            ordered: true,
            marker_span: Offsets.span_at(idx, marker_start, marker_end)
          )
        end

        nil
      end

      def try_blockquote(idx, lines, start_idx)
        return nil if start_idx >= lines.length

        first = lines[start_idx]
        m = BQ_RE.match(first.text)
        return nil unless m

        first_segment = m[1] || ''
        cp_idx = first.text.index(first_segment)
        segments = [first_segment]
        segment_map = [
          SegmentOffset.new(
            text_offset: 0,
            source_offset: first.start_offset + Offsets.to_utf16_offset(first.text, cp_idx)
          )
        ]
        joined_text_offset = Offsets.utf16_len(first_segment)

        i = start_idx + 1
        end_offset = first.end_offset
        while i < lines.length
          ln = lines[i]
          next_m = BQ_RE.match(ln.text)
          break unless next_m

          segment = next_m[1] || ''
          cp_idx2 = ln.text.index(segment)
          joined_text_offset += 1 # newline separator
          segment_map << SegmentOffset.new(
            text_offset: joined_text_offset,
            source_offset: ln.start_offset + Offsets.to_utf16_offset(ln.text, cp_idx2)
          )
          segments << segment
          joined_text_offset += Offsets.utf16_len(segment)
          end_offset = ln.end_offset
          i += 1
        end

        [
          Blockquote.new(
            text: segments.join("\n"),
            span: Offsets.span_at(idx, first.start_offset, end_offset),
            segment_map: segment_map
          ),
          i
        ]
      end

      def consume_paragraph(idx, lines, start_idx, plugins)
        raise 'invariant: start_idx out of range' if start_idx >= lines.length

        first = lines[start_idx]
        end_idx = start_idx
        while end_idx + 1 < lines.length
          candidate_idx = end_idx + 1
          candidate = lines[candidate_idx]
          break if candidate.text.strip.empty?
          break if starts_another_block?(candidate.text)
          break if ROW_RE.match?(candidate.text)
          break if starts_table?(lines, candidate_idx)
          break if run_plugins(idx, lines, candidate_idx, plugins)

          end_idx += 1
        end

        last = lines[end_idx]
        start_offset = first.start_offset
        end_offset = last.end_offset
        [
          Paragraph.new(
            text: Offsets.slice_at(idx, start_offset, end_offset),
            span: Offsets.span_at(idx, start_offset, end_offset),
            segment_map: [SegmentOffset.new(text_offset: 0, source_offset: start_offset)]
          ),
          end_idx + 1
        ]
      end

      # True when +text+ opens a block that ends a paragraph or a table without a
      # blank line.
      def starts_another_block?(text)
        [PARA_HEADING_RE, UL_RE, OL_RE, BQ_RE, FENCE_RE, THEMATIC_RE, COMMENT_RE].any? { |re| re.match?(text) }
      end

      def try_comment(idx, lines, start_idx)
        start = lines[start_idx]
        return nil unless start && COMMENT_RE.match?(start.text)

        open_cp = start.text.index('<!--') + 4
        open = start.start_offset + Offsets.to_utf16_offset(start.text, open_cp)
        i = start_idx
        close = nil
        while i < lines.length
          ln = lines[i]
          at = ln.text.index('-->', i == start_idx ? open_cp : 0)
          if at
            close = ln.start_offset + Offsets.to_utf16_offset(ln.text, at)
            break
          end
          i += 1
        end
        last = lines[[i, lines.length - 1].min]
        # Anything after `-->` on its line still belongs to the block; it makes
        # the content more than tags, so the text keeps it.
        text = if close
                 Offsets.slice_at(idx, open, close) + Offsets.slice_at(idx, close + 3, last.end_offset)
               else
                 Offsets.slice_at(idx, open, last.end_offset)
               end
        [Comment.new(text: text, span: Offsets.span_at(idx, start.start_offset, last.end_offset)), i + 1]
      end

      def try_fence(idx, lines, start_idx)
        return nil if start_idx >= lines.length

        start = lines[start_idx]
        open_m = FENCE_RE.match(start.text)
        return nil unless open_m

        fence_marker = open_m[1] || ''
        info = (open_m[2] || '').strip

        i = start_idx + 1
        body_start = nil
        body_end = nil
        end_offset = start.end_offset

        while i < lines.length
          ln = lines[i]
          close_m = FENCE_RE.match(ln.text)
          if close_m && (close_m[1] || '').length >= fence_marker.length
            end_offset = ln.end_offset
            break
          end
          body_start = ln.start_offset if body_start.nil?
          body_end = ln.end_offset + 1 # +1 to include the '\n' after this line
          i += 1
        end

        body = body_start.nil? || body_end.nil? ? '' : Offsets.slice_at(idx, body_start, body_end)

        fallback = start.end_offset
        body_span = Offsets.span_at(idx, body_start || fallback, body_end || fallback)
        [
          Fence.new(
            info: info,
            body: body,
            body_span: body_span,
            span: Offsets.span_at(idx, start.start_offset, end_offset)
          ),
          i + 1
        ]
      end

      # True when the line at +idx+ is a table header: a delimiter row follows
      # it. GFM makes the outer pipes of both optional. Without them the
      # delimiter row still needs a pipe and as many columns as the header, so
      # that text above a `---` is not taken for a table.
      def starts_table?(lines, idx)
        return false if idx + 1 >= lines.length

        header = lines[idx].text
        delimiter = lines[idx + 1].text
        return false unless DELIM_RE.match?(delimiter) && delimiter.include?('|')
        return false unless HEADER_ROW_RE.match?(header)
        return false if starts_another_block?(header) || starts_another_block?(delimiter)
        return true if ROW_RE.match?(header) && ROW_RE.match?(delimiter)

        TableCells.column_count(header) == TableCells.column_count(delimiter)
      end

      # A table's body runs to a blank line or the start of another block, per
      # GFM: any other line is a row, whatever pipes it has (#250).
      def try_table(idx, lines, start_idx)
        return nil unless starts_table?(lines, start_idx)

        header_line = lines[start_idx]
        delim_line = lines[start_idx + 1]
        header_cells, header_cell_spans = TableCells.parse_row_cells(header_line.text, header_line.start_offset,
                                                                     idx)
        header = Row.new(
          cells: header_cells,
          cell_spans: header_cell_spans,
          span: Offsets.span_at(idx, header_line.start_offset, header_line.end_offset)
        )

        rows = []
        i = start_idx + 2
        while i < lines.length
          ln = lines[i]
          break if ln.text.strip.empty? || starts_another_block?(ln.text)

          cells, cell_spans = TableCells.parse_row_cells(ln.text, ln.start_offset, idx)
          rows << Row.new(
            cells: cells,
            cell_spans: cell_spans,
            span: Offsets.span_at(idx, ln.start_offset, ln.end_offset)
          )
          i += 1
        end

        last_row = rows.last
        end_offset = last_row ? last_row.span.end_offset : delim_line.end_offset
        [
          Table.new(
            span: Offsets.span_at(idx, header_line.start_offset, end_offset),
            header: header,
            rows: rows
          ),
          i
        ]
      end
    end
  end
end
