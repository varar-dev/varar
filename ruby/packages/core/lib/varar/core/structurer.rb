# frozen_string_literal: true

require 'varar/core/span'
require 'varar/core/ast'

module Varar
  module Core
    # Group scanned blocks into candidate Examples, tracking heading scope and
    # orphan attachments. This is pure syntax — it does NOT decide where one
    # example ends and the next begins. Each candidate records
    # +preceded_by_delimiter+ (a heading or `---` sits before it) and the planner
    # decides which adjacent matching candidates are one example. Port of
    # structurer.ts. See ADR 0012 and ADR 0022.
    module Structurer
      # A tag name (ADR 0020): lower-case letters, digits and hyphens, not
      # starting with a hyphen. The same rule names a group.
      TAG_TOKEN = /\A@([a-z0-9][a-z0-9-]*)\z/

      module_function

      # The tags of a comment whose WHOLE content is `@name` tokens separated by
      # whitespace, or nil for any other comment — which is simply ignored.
      def tags_of(comment_text)
        tokens = comment_text.split
        return nil if tokens.empty?

        tags = []
        tokens.each do |token|
          m = TAG_TOKEN.match(token)
          return nil unless m

          tags << m[1]
        end
        tags.freeze
      end

      def union(*lists)
        lists.flatten.uniq.sort.freeze
      end

      def structure(path, source, blocks, idx = Offsets.index(source))
        examples = []
        orphan_attachments = []
        headings = []
        scope_stack = [] # [[level, text, tags], ...]
        tag_comments = []
        # Tags on the whole oath: a tag comment above its first heading.
        oath_tags = []
        # A tag comment waiting for the block after it to say what it tags.
        pending = nil
        settle = lambda do |target, example = nil|
          return [] unless pending

          tags, span = pending
          pending = nil
          tag_comments << TagComment.new(tags: tags, span: span, target: target, example: example)
          tags
        end
        last_example_idx = -1
        attachment_open = false
        # A heading or thematic break seen since the previous candidate — the
        # next candidate is then delimiter-preceded. Starts true so the first
        # candidate in the file counts as delimiter-preceded (nothing to merge
        # into).
        delimiter_pending = true

        blocks.each do |block|
          # A tag comment followed by a table, a fence, an image or a `---` tags
          # nothing.
          settle.call('nothing') if %w[table fence image thematic_break].include?(block.kind)
          case block.kind
          when 'comment'
            # Not prose, not a delimiter: it leaves the open example and any
            # attachment window as they were. Only a tag comment means anything.
            settle.call('nothing') if pending
            tags = tags_of(block.text)
            pending = [tags, block.span] if tags

          when 'heading'
            section_tags = []
            if pending
              if headings.empty?
                oath_tags = union(oath_tags, settle.call('oath'))
              else
                section_tags = settle.call('section')
              end
            end
            # Pop deeper-or-equal-level entries before pushing the new heading.
            scope_stack.pop while !scope_stack.empty? && scope_stack.last[0] >= block.level
            scope_stack << [block.level, block.text, section_tags]
            headings << block
            attachment_open = false
            delimiter_pending = true

          when 'paragraph', 'list_item', 'blockquote'
            own = settle.call('example', examples.length)
            examples << Example.new(
              scope_stack: scope_stack.map { |(_, text)| text },
              span: block.span,
              body: [block],
              preceded_by_delimiter: delimiter_pending,
              tags: union(oath_tags, *scope_stack.map { |(_, _, tags)| tags }, own)
            )
            last_example_idx = examples.length - 1
            attachment_open = true
            delimiter_pending = false

          when 'table', 'fence', 'image'
            if attachment_open && last_example_idx >= 0
              prev = examples[last_example_idx]
              new_span = Offsets.span_at(idx, prev.span.start_offset, block.span.end_offset)
              examples[last_example_idx] = Example.new(
                scope_stack: prev.scope_stack,
                span: new_span,
                body: prev.body + [block],
                preceded_by_delimiter: prev.preceded_by_delimiter,
                tags: prev.tags
              )
            else
              orphan_attachments << block
            end

          when 'thematic_break'
            attachment_open = false
            delimiter_pending = true
          end
        end

        settle.call('nothing')
        # A tag comment above the first heading tags the whole oath, including
        # the candidates already seen above it.
        tagged = oath_tags.empty? ? examples : examples.map { |ex| ex.with(tags: union(ex.tags, oath_tags)) }
        Doc.new(
          path: path,
          source: source,
          examples: tagged,
          orphan_attachments: orphan_attachments,
          headings: headings,
          tag_comments: tag_comments
        )
      end
    end
  end
end
