# frozen_string_literal: true

module Varar
  module Core
    # A planning/run diagnostic on the shared rail. code is one of
    # "ambiguous-match", "error-fence-without-step", "drift",
    # "reference-not-found", "reference-empty", "reference-cycle",
    # "ambiguous-anchor", "near-miss", "tag-attaches-to-nothing",
    # "tag-merges-into-example", "oath-without-examples",
    # "example-without-sensor". Port of diagnostics.ts.
    Diagnostic = Data.define(:code, :severity, :message, :span)
    Candidate = Data.define(:expression, :source_file, :source_line)
    AmbiguousInput = Data.define(:text, :span, :candidates)

    # What a project makes of a configurable diagnostic: 'off' drops it, 'warn'
    # reports it without failing a run, 'error' fails the run. A code a project
    # does not name keeps its default.
    DEFAULT_DIAGNOSTIC_LEVELS = { 'example-without-sensor' => 'warn' }.freeze

    module Diagnostics
      module_function

      # The level of a configurable +code+: what +levels+ (a sparse hash from
      # code to level, as varar.config.json's `diagnostics` holds it) says,
      # else the code's default.
      def level(levels, code)
        levels[code] || DEFAULT_DIAGNOSTIC_LEVELS.fetch(code)
      end

      # An example in which every step is a stimulus (#220): it checks nothing
      # but that its steps don't throw. +severity+ comes from the project's
      # level for it.
      def example_without_sensor(span, severity)
        Diagnostic.new(
          severity: severity,
          code: 'example-without-sensor',
          message: "This example has no sensor, so it checks nothing but that its steps don't throw. " \
                   'Write a sensor for the outcome it describes.',
          span: span
        )
      end

      # An oath in which nothing matched a step (#220). The `docs` globs
      # declared it an oath, so one in which nothing runs is a mistake: an oath
      # written ahead of its steps, or a document that is not an oath at all.
      # Not reported when a reference runs the oath's paragraphs elsewhere, or
      # when another error already explains why nothing was planned.
      def oath_without_examples(span)
        Diagnostic.new(
          severity: 'error',
          code: 'oath-without-examples',
          message: 'This oath has no example: no sentence in it matches a step. Write the steps, ' \
                   'or leave the file out of the `docs` globs in varar.config.json.',
          span: span
        )
      end

      # A tag comment (ADR 0020) whose next block is not a heading or a
      # paragraph that belongs to an example: it tags nothing. An error, because
      # a selection by tag would quietly shrink by the examples its author meant
      # to tag.
      def tag_attaches_to_nothing(span)
        Diagnostic.new(
          severity: 'error',
          code: 'tag-attaches-to-nothing',
          message: 'This tag comment tags nothing: put it directly above a heading, ' \
                   'or above a paragraph that is an example.',
          span: span
        )
      end

      # A tag comment above a paragraph that joins the example already open — a
      # comment is not a delimiter, so the two paragraphs are one example. The
      # tags still apply to that whole example; the author most likely forgot a
      # `---`.
      # A tag comment above a heading whose section, subsections included,
      # holds no example. It tags nothing just as one above prose does, and gets
      # the same code (#220).
      def tag_covers_no_example(span)
        Diagnostic.new(
          severity: 'error',
          code: 'tag-attaches-to-nothing',
          message: 'This tag comment tags nothing: there is no example in what it covers.',
          span: span
        )
      end

      def tag_merges_into_example(span)
        Diagnostic.new(
          severity: 'warning',
          code: 'tag-merges-into-example',
          message: 'This tag comment is above a paragraph that continues the example before it, ' \
                   'so it tags that whole example. Add a `---` or a heading above the comment ' \
                   'to start a new example.',
          span: span
        )
      end

      def ambiguous_match(input)
        lines = input.candidates.map do |c|
          "  '#{c.expression}'    at #{c.source_file}:#{c.source_line}"
        end.join("\n")
        Diagnostic.new(
          severity: 'error',
          code: 'ambiguous-match',
          message: "Ambiguous step: \"#{input.text}\"\nMatched by:\n#{lines}",
          span: input.span
        )
      end

      def drift_detected(name, span)
        Diagnostic.new(
          severity: 'error',
          code: 'drift',
          message: "This paragraph was an example and no longer matches any step (drift): \"#{name}\".\n" \
                   'Fix the step so it matches again, or accept it as prose (run in update mode).',
          span: span
        )
      end

      def error_fence_without_step(span)
        Diagnostic.new(
          severity: 'error',
          code: 'error-fence-without-step',
          message: 'This `error` fence marks the example as expected-to-fail, ' \
                   'but the example has no step to run.',
          span: span
        )
      end

      # A reference block (ADR 0016) points at an oath the workspace does not
      # hold. Never prose: a link-only block that resolves to nothing has no
      # other reading, so it fails the run rather than degrading silently.
      def reference_not_found(text, path, span)
        Diagnostic.new(
          severity: 'error',
          code: 'reference-not-found',
          message: %(Reference to "#{text}" points at "#{path}", which is not an oath in this ) +
                   "workspace.\nCheck the path, and that the file is matched by the `docs` globs " \
                   'in varar.config.json.',
          span: span
        )
      end

      # The referenced document exists but the section contributes no steps — a
      # mistyped anchor, or a section that is pure prose.
      def reference_empty(text, path, slug, span)
        where = slug.empty? ? path : "#{path}##{slug}"
        Diagnostic.new(
          severity: 'error',
          code: 'reference-empty',
          message: %(Reference to "#{text}" resolves to "#{where}", which contributes no steps.\n) +
                   'Check the heading the anchor names, and that its section contains a matching ' \
                   'paragraph.',
          span: span
        )
      end

      # The anchor names more than one heading in the referenced document:
      # GitHub would disambiguate with a numeric suffix, but a reference that
      # could mean either section is an error, not a guess (ADR 0016).
      def ambiguous_anchor(text, path, slug, heading_lines, span)
        Diagnostic.new(
          severity: 'error',
          code: 'ambiguous-anchor',
          message: "Reference to \"#{text}\" is ambiguous: \"#{path}\" has #{heading_lines.length} headings " \
                   "with the anchor \"##{slug}\" (lines #{heading_lines.join(', ')}).\n" \
                   'Rename the headings so each has an anchor of its own.',
          span: span
        )
      end

      # References may nest to any depth (depth is a style question, not a
      # rule), so a chain that reaches a section already on it must be reported
      # rather than recursed into.
      def reference_cycle(chain, span)
        Diagnostic.new(
          severity: 'error',
          code: 'reference-cycle',
          message: "Reference cycle: #{chain.join(' → ')}.",
          span: span
        )
      end
    end
  end
end
