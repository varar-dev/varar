# frozen_string_literal: true

require 'varar/core/span'

module Varar
  module Core
    # Maps a block-text offset to its source offset. Block text is the raw
    # source minus BLOCK markers only (list bullets, blockquote `>` prefixes);
    # inline markup is never stripped. A paragraph/list item has a single
    # entry; a blockquote one entry per quoted line.
    SegmentOffset = Data.define(:text_offset, :source_offset)

    Heading = Data.define(:level, :text, :span) do
      def kind = 'heading'
    end

    Paragraph = Data.define(:text, :span, :segment_map) do
      def kind = 'paragraph'
    end

    ListItem = Data.define(:text, :span, :segment_map, :ordered, :marker_span) do
      def kind = 'list_item'
    end

    Blockquote = Data.define(:text, :span, :segment_map) do
      def kind = 'blockquote'
    end

    Row = Data.define(:cells, :cell_spans, :span)

    Table = Data.define(:span, :header, :rows) do
      def kind = 'table'
    end

    Fence = Data.define(:span, :info, :body, :body_span) do
      def kind = 'fence'
    end

    # A paragraph that is nothing but one image (ADR 0023): the slot of the
    # step before it. +target+ is the destination as written, without `<…>`;
    # +target_span+ is where it sits in the source. +title+ is nil when the
    # image has none.
    Image = Data.define(:span, :alt, :target, :target_span, :title) do
      def initialize(span:, alt:, target:, target_span:, title: nil)
        super
      end

      def kind = 'image'
    end

    ThematicBreak = Data.define(:span) do
      def kind = 'thematic_break'
    end

    # An HTML comment block (ADR 0020): a line that starts with `<!--` (after
    # up to three spaces) opens it, and the line holding `-->` ends it, as in
    # CommonMark. It is not prose, not a delimiter, and never part of a
    # neighbouring paragraph. +text+ is what sits between `<!--` and `-->`.
    Comment = Data.define(:text, :span) do
      def kind = 'comment'
    end

    # A comment whose whole content is `@name` tokens (ADR 0020), and what the
    # block after it made it tag:
    # - 'oath': it sits above the oath's first heading, so every example carries it;
    # - 'section': the heading after it, with its subsections;
    # - 'example': the candidate after it — +example+ is its index in +examples+;
    # - 'nothing': anything else followed it, or nothing did.
    TagComment = Data.define(:tags, :span, :target, :example) do
      def initialize(tags:, span:, target:, example: nil)
        super
      end
    end

    # +preceded_by_delimiter+ is true when a heading or thematic break (`---`)
    # sits between this candidate and the previous one (also true for the first
    # candidate). The planner never joins such a candidate to the example before
    # it. See ADR 0012 and ADR 0022.
    # +tags+: the tags this candidate carries (ADR 0020) — its own tag
    # comment's, its enclosing sections', and the oath's — sorted, de-duplicated.
    Example = Data.define(:scope_stack, :span, :body, :preceded_by_delimiter, :tags) do
      def initialize(scope_stack:, span:, body:, preceded_by_delimiter:, tags: [])
        super
      end
    end

    # +headings+ is every heading in the document in source order — the same
    # Heading values the scanner produced. The planner uses it to tell whether
    # a reference anchor names one section or several (ADR 0016).
    # +tag_comments+ is every tag comment, in order, with what it tags (ADR 0020).
    Doc = Data.define(:path, :source, :examples, :orphan_attachments, :headings, :tag_comments) do
      def initialize(path:, source:, examples:, orphan_attachments:, headings:, tag_comments: [])
        super
      end
    end
  end
end
