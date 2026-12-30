# frozen_string_literal: true

require 'varar/core/span'
require 'varar/core/ast'
require 'varar/core/cell_diff'
require 'varar/core/comparator'
require 'varar/core/media_type'
require 'varar/core/diagnostics'
require 'varar/core/matcher'
require 'varar/core/reference'
require 'varar/core/sentences'
require 'varar/core/structurer'

module Varar
  module Core
    DocString = Data.define(:content, :content_type, :span)

    # param_texts: the notation each parameter matched, sliced at plan time from
    # the document the step was WRITTEN in — consumers must use it rather than
    # slicing the running oath's source, because a step a reference block
    # spliced in (ADR 0016) has spans in a different document.
    # doc_path: set only on such a spliced step — the document its spans belong to.
    # image: the image block after the step (ADR 0023) — the last argument of
    # the handler, and for a sensor its last comparison slot.
    PlannedStep = Data.define(:text, :match_span, :param_spans, :param_texts, :step_def, :args, :formats,
                              :data_table, :doc_string, :doc_path, :image) do
      def initialize(text:, match_span:, param_spans:, step_def:, args:, param_texts: [], formats: [],
                     data_table: nil, doc_string: nil, doc_path: nil, image: nil)
        super
      end
    end

    # An image block as planned (ADR 0023). +path+ is the file from the
    # workspace root — the target resolved against the oath; the root is the
    # directory varar.config.json is in, and a path that starts with `../`
    # climbs out of it. +path+ is nil when the target is not a relative file,
    # +media_type+ nil when the extension does not say; either fails the step
    # when it runs. +span+ is the target as written: where a mismatch is
    # anchored. +comparator+ is the project's comparator for +media_type+,
    # resolved here like a step's definition is; nil when the project
    # registered none for it.
    PlannedImage = Data.define(:target, :path, :media_type, :alt, :title, :span, :comparator) do
      def initialize(target:, alt:, span:, path: nil, media_type: nil, title: nil, comparator: nil)
        super
      end
    end

    HeaderBinding = Data.define(:match_span, :param_spans, :step_def)

    # name: what a report shows (ADR 0017) — the innermost heading, `heading ›
    # first sentence` when several examples share it, numbered when still
    # equal. Presentation only, never an identity.
    # key: the example's identity — its first paragraph's normalised text (see
    # Plan.derive_example_key). Stable under heading edits and renumbering.
    # tags: the example's tags (ADR 0020) — those of the paragraphs it is made
    # of, of the sections enclosing it and of the oath — sorted, de-duplicated.
    # Not part of its name or key: adding or removing a tag is never drift.
    PlannedExample = Data.define(:name, :key, :scope_stack, :span, :steps, :tags, :header_binding, :row_checks,
                                 :expected_outcome, :expected_error_message) do
      def initialize(name:, key:, scope_stack:, span:, steps:, tags: [], header_binding: nil, row_checks: nil,
                     expected_outcome: nil, expected_error_message: nil)
        super
      end
    end

    # `consumed` holds the spans of the candidate paragraphs left out because a
    # reference block consumes the section they sit in (ADR 0016) — from this
    # document or another. They run where they are referenced, not here, so
    # drift treats them as neither live nor drifted (#117).
    ExecutionPlan = Data.define(:doc, :examples, :diagnostics, :consumed)

    # Produce an ExecutionPlan from a Doc + Registry: match step expressions
    # against every text block, attach trailing tables/fences, detect
    # header-bound tables, and collect diagnostics. Port of plan.ts.
    module Plan
      BlockPlan = Data.define(:steps, :ambiguities)

      # What one `plan` call derives once and every candidate then shares: the
      # index that narrows which steps a sentence is tried against, and a
      # source index per document spans are taken from — the planned one, plus
      # any a reference block reaches into. Deriving either per sentence or per
      # span is what made planning cost sentences × steps and spans × document
      # length (varar-dev/varar#130).
      Context = Data.define(:registry, :step_index, :indexes) do
        def self.for(registry)
          new(registry: registry, step_index: StepIndex.create(registry.steps), indexes: {}.compare_by_identity)
        end

        # The Offsets.index of +doc+'s source, built the first time it is asked for.
        def index_of(doc)
          indexes[doc] ||= Offsets.index(doc.source)
        end
      end
      Ambiguity = Data.define(:match_start, :match_end, :candidates)

      # A candidate paragraph, planned in isolation (Phase 1). Either a
      # header-bound table (standalone rows) or a step-bearing candidate the
      # grouping pass may merge into an open example.
      HeaderBoundUnit = Data.define(:rows)
      # A reference block: its whole text is a link to an oath section, whose
      # steps are spliced in here (ADR 0016). Never prose, so it does not close
      # the open example. Its span and scope stack are the referring
      # document's: the example it opens lives here, not in the section.
      ReferenceUnit = Data.define(:reference, :preceded_by_delimiter, :span, :scope_stack, :tags)
      # list_item: the candidate is a list item — the next item of the list
      # joins it. attached: a table or doc string follows the candidate's text
      # — the next matching candidate joins it (ADR 0022).
      StepsUnit = Data.define(:matched, :preceded_by_delimiter, :key, :scope_stack, :span, :steps, :tags,
                              :expected_outcome, :expected_error_message, :list_item, :attached)

      # An open, merging example being built up across adjacent matching
      # candidates in Phase 2.
      # key_from_reference: true while the key came from a spliced
      # (referenced) paragraph and is waiting to be replaced by the example's
      # own first matching paragraph.
      MergedExample = Struct.new(:key, :scope_stack, :start_offset, :end_offset, :steps,
                                 :expected_outcome, :expected_error_message, :key_from_reference, :tags)

      module_function

      # +levels+ is the project's level per configurable diagnostic — a sparse
      # hash from code to 'off'/'warn'/'error', as varar.config.json's
      # `diagnostics` holds it. A code it does not name keeps its default.
      def plan(doc, registry, workspace, levels = {})
        diagnostics = []
        ctx = Context.for(registry)

        # A section another oath references stops being a standalone example:
        # it runs where it is referenced, not here (ADR 0016).
        whole_file = Reference.section_key(doc.path, '')
        consumed = lambda do |ex|
          workspace.referenced.include?(whole_file) ||
            ex.scope_stack.any? do |h|
              workspace.referenced.include?(Reference.section_key(doc.path, Reference.slugify(h)))
            end
        end

        # Phase 1: plan each candidate paragraph independently into a "unit".
        # Each unit is paired with its candidate's index in doc.examples.
        units = doc.examples.each_with_index.reject { |ex, _| consumed.call(ex) }
                   .map { |ex, index| [plan_candidate(ex, doc, ctx, diagnostics), index] }

        # ADR 0020: the candidates a tag comment sits directly above, and that
        # comment's span, to report a tag that ends up tagging nothing or
        # merging into the example before it.
        tagged_by = {}
        doc.tag_comments.each do |c|
          diagnostics << Diagnostics.tag_attaches_to_nothing(c.span) if c.target == 'nothing'
          tagged_by[c.example] = c.span if c.target == 'example' && !c.example.nil?
        end

        # Phase 2: group adjacent candidates into examples. A matching candidate
        # starts a new example, unless the candidate before it leaves the
        # example open (ADR 0022): one that ends with a table or doc string, a
        # reference block, or a list item when this one is a list item too. A
        # reference block itself always joins the open example. A heading or
        # `---` between two candidates always starts a new one. A non-matching
        # candidate (prose) is a delimiter: it closes the open example and is
        # dropped. A header-bound table candidate is standalone — one example
        # per row.
        examples = []
        open = nil
        # What the last candidate of the open example lets join it: :any
        # matching candidate, only a :list item, or :none.
        carry = :none
        flush = lambda do
          examples << finish_merged(open, ctx.index_of(doc)) if open
          open = nil
          carry = :none
        end
        joins = lambda do |unit|
          !open.nil? && !unit.preceded_by_delimiter &&
            (carry == :any || (carry == :list && unit.list_item))
        end
        units.each do |unit, index|
          tag_comment = tagged_by[index]
          if unit.is_a?(HeaderBoundUnit)
            flush.call
            examples.concat(unit.rows)
            next
          end
          if unit.is_a?(ReferenceUnit)
            # Splice the referenced section's steps in at this position. Only
            # the reference block itself is subject to the delimiter rule;
            # everything it splices in belongs to the same sequence, so a
            # section of several paragraphs stays one example.
            resolve_reference(unit, doc, ctx, workspace, diagnostics, []).each_with_index do |spliced, i|
              if open && (i.positive? || !unit.preceded_by_delimiter)
                merge_into(open, spliced, from_reference: true)
                if i.zero?
                  # The reference block's own tags join the open example.
                  open.tags = Structurer.union(open.tags, unit.tags)
                  diagnostics << Diagnostics.tag_merges_into_example(tag_comment) if tag_comment
                end
              else
                flush.call
                open = start_merged(spliced)
                # An example that OPENS with a reference is keyed by its own
                # first matching paragraph, not by the section it pulls in, and
                # it sits under THIS document's headings, not the section's.
                open.key_from_reference = true
                open.scope_stack = unit.scope_stack
                open.start_offset = unit.span.start_offset
                # A referenced section lends its steps, not its tags.
                open.tags = unit.tags
              end
              # A spliced unit's span is in the referenced document; the
              # example's span is in this one. It ends at the reference block
              # until a later paragraph of the example's own extends it.
              open.end_offset = unit.span.end_offset
            end
            # An example goes on after a reference block, whatever it spliced in.
            carry = :any if open
            next
          end
          unless unit.matched
            # Prose paragraph — a delimiter. Drop it and end the open example.
            # A tag comment above it tags nothing.
            diagnostics << Diagnostics.tag_attaches_to_nothing(tag_comment) if tag_comment
            flush.call
            next
          end
          if open && joins.call(unit)
            merge_into(open, unit)
            diagnostics << Diagnostics.tag_merges_into_example(tag_comment) if tag_comment
          else
            flush.call
            open = start_merged(unit)
          end
          carry = if unit.attached
                    :any
                  elsif unit.list_item
                    :list
                  else
                    :none
                  end
        end
        flush.call

        # A tag comment above a heading tags a section; one that covers no
        # example tags nothing (#220). A section a reference consumes runs where
        # it is referenced, so its candidates still count as covered.
        starts = examples.map { |ex| ex.span.start_offset } +
                 doc.examples.select { |ex| consumed.call(ex) }.map { |ex| ex.span.start_offset }
        doc.tag_comments.each do |c|
          next unless c.target == 'section'

          from, to = section_range(doc, c.span.end_offset)
          next if starts.any? { |offset| from <= offset && (to.nil? || offset < to) }

          diagnostics << Diagnostics.tag_covers_no_example(c.span)
        end

        consumed_spans = doc.examples.select { |ex| consumed.call(ex) }.map(&:span)
        # An oath in which nothing runs (#220) — unless a reference runs its
        # paragraphs elsewhere, or another error already says why.
        if examples.empty? && consumed_spans.empty? && diagnostics.none? { |d| d.severity == 'error' }
          diagnostics << Diagnostics.oath_without_examples(anchor_span(doc))
        end

        diagnostics.concat(examples_without_sensor(examples, diagnostics, levels))

        ExecutionPlan.new(doc: doc, examples: name_examples(examples), diagnostics: diagnostics,
                          consumed: consumed_spans)
      end

      # An example in which every step is a stimulus (#220), reported at the
      # project's level. Not reported for an expected-to-fail example, whose
      # failure is the outcome, or while the oath has an error: an ambiguous
      # sentence is not planned, and it may be the sensor. A step with no role
      # settles nothing, so an example holding one is left alone. The rows of a
      # header-bound table share one diagnostic, at their binding paragraph.
      def examples_without_sensor(examples, diagnostics, levels)
        level = Diagnostics.level(levels, 'example-without-sensor')
        return [] if level == 'off' || diagnostics.any? { |d| d.severity == 'error' }

        severity = level == 'error' ? 'error' : 'warning'
        sensorless = examples.select do |ex|
          ex.expected_outcome != 'fail' && ex.steps.all? { |step| step.step_def.kind == 'stimulus' }
        end
        sensorless.map { |ex| ex.header_binding&.match_span || ex.span }
                  .uniq(&:start_offset)
                  .map { |span| Diagnostics.example_without_sensor(span, severity) }
      end

      # Where a diagnostic about the whole oath points: its first heading, else
      # its first paragraph, else the start of the file.
      def anchor_span(doc)
        doc.headings.first&.span || doc.examples.first&.span ||
          Span.new(start_offset: 0, end_offset: 0, start_line: 1, start_col: 1, end_line: 1, end_col: 1)
      end

      # The offsets a section spans: from the first heading at or after
      # `offset` to the next heading of the same or a higher level, or (nil) the
      # end of the document.
      def section_range(doc, offset)
        at = doc.headings.index { |h| h.span.start_offset >= offset }
        return [offset, offset] if at.nil?

        heading = doc.headings[at]
        later = doc.headings[(at + 1)..].find { |h| h.level <= heading.level }
        [heading.span.start_offset, later&.span&.start_offset]
      end

      # ADR 0017 §1. Name every example of one oath, in document order. A
      # header-bound row keeps its cell name. Any other example is named by its
      # innermost heading when it is the only example under that heading chain,
      # by `heading › first sentence` when it shares the chain, and by its first
      # sentence when no heading encloses it. Names still equal after that get
      # ` (2)`, ` (3)` … in document order.
      def name_examples(examples)
        sharing = examples.reject(&:header_binding).map(&:scope_stack).tally
        seen = Hash.new(0)
        examples.map do |ex|
          base = ex.header_binding ? ex.name : base_name(ex, sharing.fetch(ex.scope_stack, 0))
          seen[base] += 1
          n = seen[base]
          ex.with(name: n == 1 ? base : "#{base} (#{n})")
        end
      end

      def base_name(example, sharing_chain)
        heading = example.scope_stack.last
        return first_sentence(example.key) if heading.nil?

        sharing_chain > 1 ? "#{heading} › #{first_sentence(example.key)}" : heading
      end

      # The first sentence of an example's key, split as steps are, without its
      # terminator.
      def first_sentence(key)
        first = Sentences.split_sentences(key).first
        (first ? first.text : key).sub(/[.!?]\z/, '')
      end

      # Resolve one reference block into the step-bearing units of the section
      # it names, recursively: a referenced section may itself contain
      # reference blocks, to any depth (ADR 0016 leaves depth to the author's
      # judgement). `chain` carries the sections currently being resolved so a
      # repeat is reported as a cycle instead of recursing forever.
      def resolve_reference(unit, from_doc, ctx, workspace, diagnostics, chain)
        ref = unit.reference
        key = Reference.section_key(ref.path, ref.slug)
        if chain.include?(key)
          diagnostics << Diagnostics.reference_cycle(chain + [key], unit.span)
          return []
        end
        # A same-file reference resolves against the document being planned,
        # which is not necessarily in the workspace.
        target = ref.path == from_doc.path ? from_doc : workspace.docs[ref.path]
        if target.nil?
          diagnostics << Diagnostics.reference_not_found(ref.text, ref.path, unit.span)
          return []
        end
        # An anchor that names more than one heading could mean either section:
        # report it rather than splicing both. A whole-file reference ('' slug)
        # names no heading, so it is never ambiguous.
        unless ref.slug.empty?
          named = target.headings.select { |h| Reference.slugify(h.text) == ref.slug }
          if named.length > 1
            diagnostics << Diagnostics.ambiguous_anchor(ref.text, ref.path, ref.slug,
                                                        named.map { |h| h.span.start_line }, unit.span)
            return []
          end
        end
        out = []
        Reference.section_candidates(target, ref.slug).each do |candidate|
          planned = plan_candidate(candidate, target, ctx, diagnostics)
          if planned.is_a?(ReferenceUnit)
            out.concat(resolve_reference(planned, target, ctx, workspace, diagnostics, chain + [key]))
            next
          end
          # A header-bound table produces one example per row, which a spliced
          # step list cannot express; an `error` fence declares an outcome for
          # an example, not for a reusable fragment. Both are left out.
          next unless planned.is_a?(StepsUnit) && planned.matched

          out << tag_with_doc(planned, target.path, from_doc.path)
        end
        diagnostics << Diagnostics.reference_empty(ref.text, ref.path, ref.slug, unit.span) if out.empty?
        out
      end

      # Carry the source document's identity on every spliced step, so a failure
      # in a referenced section reports spans against the file they were written
      # in rather than the file being run.
      def tag_with_doc(unit, doc_path, host_path)
        return unit if doc_path == host_path

        unit.with(steps: unit.steps.map { |step| step.with(doc_path: doc_path) })
      end

      def start_merged(unit)
        MergedExample.new(unit.key, unit.scope_stack, unit.span.start_offset, unit.span.end_offset,
                          unit.steps.dup, unit.expected_outcome, unit.expected_error_message, false, unit.tags)
      end

      def merge_into(open, unit, from_reference: false)
        if open.key_from_reference && !from_reference
          open.key = unit.key
          open.scope_stack = unit.scope_stack
          open.key_from_reference = false
        end
        open.end_offset = unit.span.end_offset
        open.steps.concat(unit.steps)
        # A spliced paragraph's tags belong to the section it was written in.
        open.tags = Structurer.union(open.tags, unit.tags) unless from_reference
        # Any error fence in a merged part marks the whole example
        # expected-to-fail; keep the first message we see.
        return unless unit.expected_outcome == 'fail'

        open.expected_outcome = 'fail'
        return unless open.expected_error_message.nil? && !unit.expected_error_message.nil?

        open.expected_error_message = unit.expected_error_message
      end

      def finish_merged(open, idx)
        span = Offsets.span_at(idx, open.start_offset, open.end_offset)
        PlannedExample.new(
          # Named once the whole oath is planned (name_examples).
          name: open.key,
          key: open.key,
          scope_stack: open.scope_stack,
          span: span,
          steps: open.steps,
          tags: open.tags,
          expected_outcome: open.expected_outcome,
          expected_error_message: open.expected_error_message
        )
      end

      # Plan a single candidate paragraph (plus attached tables/fences) in
      # isolation. Emits ambiguity / error-fence diagnostics into +diagnostics+.
      def plan_candidate(ex, doc, ctx, diagnostics)
        source_index = ctx.index_of(doc)
        # A block whose whole text is a link to an oath section is a reference,
        # not content: never matched against step definitions, never prose.
        primary = ex.body.first
        if primary.respond_to?(:text)
          ref = Reference.reference_of(primary.text, doc.path)
          if ref
            return ReferenceUnit.new(reference: ref, preceded_by_delimiter: ex.preceded_by_delimiter,
                                     span: ex.span, scope_stack: ex.scope_stack, tags: ex.tags)
          end
        end

        had_ambiguous = false
        steps_by_block = {}

        # Pass 1: plan each text-bearing block.
        ex.body.each_with_index do |block, idx|
          next unless %w[paragraph list_item blockquote].include?(block.kind)

          result = plan_block(block.text, ctx)

          result.ambiguities.each do |collision|
            span = lift_span(source_index, block, collision.match_start, collision.match_end)
            cp_start = Offsets.cp_index_for_utf16(block.text, collision.match_start)
            cp_end = Offsets.cp_index_for_utf16(block.text, collision.match_end)
            diagnostics << Diagnostics.ambiguous_match(
              AmbiguousInput.new(
                text: Sentences.collapse_soft_breaks(block.text[cp_start...cp_end]),
                span: span,
                candidates: collision.candidates.map do |c|
                  Candidate.new(
                    expression: c.expression,
                    source_file: c.step_def.expression_source_file,
                    source_line: c.step_def.expression_source_line
                  )
                end
              )
            )
            had_ambiguous = true
          end

          next unless !had_ambiguous && !result.steps.empty?

          steps_by_block[idx] = result.steps.map do |hit|
            PlannedStep.new(
              text: Sentences.collapse_soft_breaks(Offsets.utf16_slice(block.text, hit.match_start, hit.match_end)),
              match_span: lift_span(source_index, block, hit.match_start, hit.match_end),
              param_spans: hit.param_spans.map { |p| lift_span(source_index, block, p.start, p.end) },
              param_texts: hit.param_spans.map do |p|
                Sentences.collapse_soft_breaks(Offsets.utf16_slice(block.text, p.start, p.end))
              end,
              step_def: hit.step_def,
              args: hit.args,
              formats: hit.formats
            )
          end
        end

        # Header-bound table detection.
        bound = had_ambiguous ? nil : detect_header_bound(ex, steps_by_block, source_index)
        if bound
          table, binding_step, header_spans = bound
          header_binding = HeaderBinding.new(
            match_span: binding_step.match_span,
            param_spans: header_spans,
            step_def: binding_step.step_def
          )
          rows = table.rows.map do |row|
            row_object = {}
            table.header.cells.each_with_index do |cell_name, i|
              row_object[cell_name] = i < row.cells.length ? row.cells[i] : ''
            end
            row_step = binding_step.with(match_span: row.span, args: binding_step.args + [row_object])
            row_checks = table.header.cells.each_with_index.map do |cell_name, i|
              RowCheck.new(
                column: cell_name,
                value: i < row.cells.length ? row.cells[i] : '',
                span: i < row.cell_spans.length ? row.cell_spans[i] : row.span
              )
            end
            cells = row.cells.join(' / ')
            PlannedExample.new(
              name: cells,
              key: cells,
              scope_stack: ex.scope_stack + [binding_step.text],
              span: row.span,
              steps: [row_step],
              # Every row carries its binding paragraph's tags.
              tags: ex.tags,
              header_binding: header_binding,
              row_checks: row_checks
            )
          end
          return HeaderBoundUnit.new(rows: rows)
        end

        # Error fence detection.
        error_fence = ex.body.find { |b| b.kind == 'fence' && b.info == 'error' }

        # Pass 2: attach trailing table / fence to the last step of a block.
        attachments = {}
        (1...ex.body.length).each do |idx|
          here = ex.body[idx]
          next unless steps_by_block.key?(idx - 1)

          prev_data, prev_doc, prev_image = attachments[idx - 1] || [nil, nil, nil]
          if here.kind == 'table'
            attachments[idx - 1] = [here, prev_doc, prev_image]
          elsif here.kind == 'fence' && here.info != 'error'
            attachments[idx - 1] = [
              prev_data,
              DocString.new(content: here.body, content_type: here.info, span: here.body_span),
              prev_image
            ]
          elsif here.kind == 'image'
            attachments[idx - 1] = [prev_data, prev_doc, planned_image(here, doc, ctx)]
          end
        end

        # Pass 3: rebuild the final step list, applying attachments.
        final_steps = []
        (0...ex.body.length).each do |idx|
          block_steps = steps_by_block[idx] || []
          attach = attachments[idx]
          block_steps.each_with_index do |step, s_idx|
            if s_idx == block_steps.length - 1 && attach
              data_table, doc_string, image = attach
              final_steps << step.with(data_table: data_table, doc_string: doc_string, image: image)
            else
              final_steps << step
            end
          end
        end

        runnable_steps = had_ambiguous ? [] : final_steps

        diagnostics << Diagnostics.error_fence_without_step(error_fence.span) if error_fence && runnable_steps.empty?

        expected_outcome = nil
        expected_error_message = nil
        if error_fence
          expected_outcome = 'fail'
          msg = error_fence.body.strip
          expected_error_message = msg unless msg.empty?
        end

        StepsUnit.new(
          matched: !runnable_steps.empty?,
          preceded_by_delimiter: ex.preceded_by_delimiter,
          key: derive_example_key(ex.body),
          scope_stack: ex.scope_stack,
          span: ex.span,
          steps: runnable_steps,
          tags: ex.tags,
          expected_outcome: expected_outcome,
          expected_error_message: expected_error_message,
          list_item: ex.body.first&.kind == 'list_item',
          attached: ex.body.length > 1
        )
      end

      def plan_block(text, ctx)
        all_steps = []
        all_ambiguities = []

        Sentences.split_sentences(text).each do |sentence|
          hits = Matcher.find_hits(sentence.text, ctx.registry, ctx.step_index)
          adjusted = hits.map do |h|
            Hit.new(
              expression: h.expression,
              step_def: h.step_def,
              match_start: Sentences.block_offset(sentence, h.match_start),
              match_end: Sentences.block_offset(sentence, h.match_end),
              args: h.args,
              param_spans: h.param_spans.map do |p|
                ParamSpan.new(start: Sentences.block_offset(sentence, p.start),
                              end: Sentences.block_offset(sentence, p.end))
              end,
              formats: h.formats
            )
          end
          resolved = Matcher.resolve_hits(adjusted)
          if resolved.kind == 'ambiguous'
            resolved.collisions.each do |c|
              all_ambiguities << Ambiguity.new(match_start: c.match_start, match_end: c.match_end,
                                               candidates: c.candidates)
            end
          elsif !resolved.steps.empty?
            all_steps.concat(resolved.steps)
          end
        end

        BlockPlan.new(steps: all_steps, ambiguities: all_ambiguities)
      end

      # Whole-word, case-sensitive start index of +word+ in +haystack+, or nil.
      def word_offset(haystack, word)
        m = /(?<![^\W_])#{Regexp.escape(word)}(?![^\W_])/.match(haystack)
        m&.begin(0)
      end

      # The image block after a step, as planned (ADR 0023): its path from the
      # workspace root, what its extension says it is, and the project's
      # comparator for that. Nothing is opened, and nothing fails here — a
      # target that is no file in the project fails the step when it runs.
      def planned_image(image, doc, ctx)
        media_type = MediaTypes.media_type_of(image.target)
        PlannedImage.new(
          target: image.target,
          path: if MediaTypes.relative_file?(image.target)
                  Reference.join_posix(Reference.dirname_posix(doc.path), image.target)
                end,
          media_type: media_type,
          alt: image.alt,
          title: image.title,
          span: image.target_span,
          comparator: media_type && Comparators.find_comparator(ctx.registry.comparators, media_type)
        )
      end

      def detect_header_bound(ex, steps_by_block, source_index)
        body = ex.body
        (1...body.length).each do |idx|
          here = body[idx]
          next unless here.kind == 'table'

          above = body[idx - 1]
          next unless %w[paragraph list_item blockquote].include?(above.kind)

          steps = steps_by_block[idx - 1]
          next if steps.nil? || steps.empty?

          header_cells = here.header.cells
          offsets = header_cells.map { |cell| word_offset(above.text, cell) }
          next if offsets.any?(&:nil?)

          utf16_offsets = offsets.map { |o| Offsets.to_utf16_offset(above.text, o) }
          header_spans = header_cells.each_index.map do |i|
            lift_span(source_index, above, utf16_offsets[i], utf16_offsets[i] + Offsets.utf16_len(header_cells[i]))
          end
          return [here, steps.last, header_spans]
        end
        nil
      end

      # The entire paragraph is the key — an example is often a paragraph where
      # only some sentences match steps, and the narration around them is part
      # of what identifies it. Whitespace runs collapse to single spaces (a key
      # must be one line: varar.lock stores one per line), and a single
      # trailing . ! ? is stripped.
      def derive_example_key(body)
        primary = body.find { |b| %w[paragraph list_item blockquote].include?(b.kind) }
        return '' if primary.nil?

        key = primary.text.gsub(/\s+/, ' ').strip
        key.sub(/[.!?]$/, '')
      end

      def lift_segment_offset(segment_map, text_offset)
        best = segment_map.first
        segment_map.each { |entry| best = entry if entry.text_offset <= text_offset }
        raise 'empty segment_map' if best.nil?

        best.source_offset + (text_offset - best.text_offset)
      end

      def lift_span(source_index, block, block_start, block_end)
        return block.span unless %w[paragraph list_item blockquote].include?(block.kind)

        start_src = lift_segment_offset(block.segment_map, block_start)
        end_src = lift_segment_offset(block.segment_map, block_end)
        Offsets.span_at(source_index, start_src, end_src)
      end
    end
  end
end
