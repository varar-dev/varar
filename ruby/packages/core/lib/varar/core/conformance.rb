# frozen_string_literal: true

require 'varar/core/ast'
require 'varar/core/plan'
require 'varar/core/reference'
require 'varar/core/execute'
require 'varar/core/failure_anchor'
require 'varar/core/release'

module Varar
  module Core
    # Projections from the internal pipeline values to the camelCase wire
    # dicts compared against golden/*.json. Port of conformance.ts. (var-doc
    # stage; registry/plan/trace projections are added in later stages.)
    module Conformance
      module_function

      def span_hash(span)
        {
          'startOffset' => span.start_offset,
          'endOffset' => span.end_offset,
          'startLine' => span.start_line,
          'startCol' => span.start_col,
          'endLine' => span.end_line,
          'endCol' => span.end_col
        }
      end

      def segment_hash(segment_offset)
        {
          'textOffset' => segment_offset.text_offset,
          'sourceOffset' => segment_offset.source_offset
        }
      end

      def row_hash(row)
        {
          'cells' => row.cells,
          'cellSpans' => row.cell_spans.map { |cs| span_hash(cs) },
          'span' => span_hash(row.span)
        }
      end

      def block_hash(block)
        case block.kind
        when 'paragraph', 'blockquote'
          {
            'kind' => block.kind,
            'text' => block.text,
            'span' => span_hash(block.span),
            'segmentMap' => block.segment_map.map { |so| segment_hash(so) }
          }
        when 'heading'
          {
            'kind' => block.kind,
            'level' => block.level,
            'text' => block.text,
            'span' => span_hash(block.span)
          }
        when 'list_item'
          {
            'kind' => block.kind,
            'text' => block.text,
            'span' => span_hash(block.span),
            'segmentMap' => block.segment_map.map { |so| segment_hash(so) },
            'ordered' => block.ordered,
            'markerSpan' => span_hash(block.marker_span)
          }
        when 'table'
          {
            'kind' => block.kind,
            'span' => span_hash(block.span),
            'header' => row_hash(block.header),
            'rows' => block.rows.map { |r| row_hash(r) }
          }
        when 'fence'
          {
            'kind' => block.kind,
            'span' => span_hash(block.span),
            'info' => block.info,
            'body' => block.body,
            'bodySpan' => span_hash(block.body_span)
          }
        when 'comment'
          {
            'kind' => block.kind,
            'text' => block.text,
            'span' => span_hash(block.span)
          }
        when 'image'
          result = {
            'kind' => block.kind,
            'span' => span_hash(block.span),
            'alt' => block.alt,
            'target' => block.target,
            'targetSpan' => span_hash(block.target_span)
          }
          result['title'] = block.title unless block.title.nil?
          result
        when 'thematic_break'
          {
            'kind' => block.kind,
            'span' => span_hash(block.span)
          }
        else
          raise "Unknown block kind: #{block.kind}"
        end
      end

      def example_hash(example)
        {
          'scopeStack' => example.scope_stack,
          'span' => span_hash(example.span),
          'body' => example.body.map { |b| block_hash(b) },
          'precededByDelimiter' => example.preceded_by_delimiter,
          'tags' => example.tags
        }
      end

      # Project a Doc to the wire dict for the var-doc artifact.
      def to_doc_artifact(doc)
        {
          'path' => doc.path,
          'examples' => doc.examples.map { |ex| example_hash(ex) },
          'orphanAttachments' => doc.orphan_attachments.map { |b| block_hash(b) },
          'headings' => doc.headings.map { |h| block_hash(h) },
          # The tag comments and what each tags (ADR 0020). Pinned so a port
          # that parses comments but attaches tags differently goes red.
          'tagComments' => doc.tag_comments.map { |c| tag_comment_hash(c) }
        }
      end

      def tag_comment_hash(comment)
        result = { 'tags' => comment.tags, 'span' => span_hash(comment.span), 'target' => comment.target }
        result['example'] = comment.example unless comment.example.nil?
        result
      end

      # Parameter-type names in source order from a compiled CucumberExpression.
      # The Ruby gem populates @parameter_types in source order during
      # construction (it has no public reader), mirroring the TS AST walk.
      def parameter_type_names(compiled)
        compiled.instance_variable_get(:@parameter_types).map(&:name)
      end

      # Project a Registry to the wire dict for the registry artifact.
      # +parameter_types+ is the custom-type list ({"name","regexp"}).
      def to_registry_artifact(registry, parameter_types = [])
        result = {
          'steps' => registry.steps.map do |s|
            { 'expression' => s.expression, 'parameterTypeNames' => parameter_type_names(s.compiled) }
          end,
          'parameterTypes' => parameter_types.map do |p|
            { 'name' => p['name'], 'regexp' => p['regexp'] }
          end
        }
        # The media types a comparator is registered for (ADR 0023), sorted.
        # Absent when the bundle registers none.
        result['comparators'] = registry.comparators.map(&:media_type).sort unless registry.comparators.empty?
        result
      end

      # The planned image without its comparator, which is a function.
      def planned_image_hash(image)
        result = { 'target' => image.target, 'alt' => image.alt, 'span' => span_hash(image.span) }
        result['path'] = image.path unless image.path.nil?
        result['mediaType'] = image.media_type unless image.media_type.nil?
        result['title'] = image.title unless image.title.nil?
        result
      end

      def doc_string_hash(doc_string)
        {
          'content' => doc_string.content,
          'contentType' => doc_string.content_type,
          'span' => span_hash(doc_string.span)
        }
      end

      # Project an ExecutionPlan to the wire dict for the plan artifact.
      def to_plan_artifact(plan)
        source = plan.doc.source
        {
          'examples' => plan.examples.map { |ex| planned_example_hash(ex, source) },
          'diagnostics' => plan.diagnostics.map do |d|
            { 'code' => d.code, 'severity' => d.severity, 'span' => span_hash(d.span) }
          end
        }
      end

      def planned_example_hash(example, source)
        result = {
          'name' => example.name,
          'key' => example.key,
          'scopeStack' => example.scope_stack,
          'span' => span_hash(example.span),
          'tags' => example.tags,
          'expectedOutcome' => example.expected_outcome || 'pass'
        }
        result['expectedErrorMessage'] = example.expected_error_message if example.expected_error_message
        result['steps'] = example.steps.map { |s| planned_step_hash(s, source) }
        result
      end

      def planned_step_hash(step, _source)
        step_names = parameter_type_names(step.step_def.compiled)
        result = {
          'text' => step.text,
          'matchSpan' => span_hash(step.match_span),
          'paramSpans' => step.param_spans.map { |s| span_hash(s) },
          'matchedExpression' => step.step_def.expression,
          'args' => step.param_texts.each_with_index.map do |value, i|
            {
              'value' => value,
              'parameterType' => i < step_names.length ? step_names[i] : nil
            }
          end
        }
        # Present only on a step a reference block spliced in from another oath
        # (ADR 0016): the document its spans belong to.
        result['docPath'] = step.doc_path if step.doc_path
        result['dataTable'] = block_hash(step.data_table) if step.data_table
        result['docString'] = doc_string_hash(step.doc_string) if step.doc_string
        result['image'] = planned_image_hash(step.image) if step.image
        result
      end

      # Return the file stem: "path/to/foo.steps.rb" -> "foo.steps".
      def file_stem(path)
        File.basename(path, '.*')
      end

      # Project an execution error to a FailureArtifact dict. line and anchor
      # are deterministic source positions (never scraped from a backtrace).
      def to_failure_artifact(error, match_span)
        line = match_span.start_line
        anchor = span_hash(FailureAnchor.failure_anchor(error, match_span))
        case error
        when CellMismatchError
          {
            'kind' => 'cell-mismatch', 'line' => line, 'anchor' => anchor,
            'message' => error.message,
            'cells' => error.cells.map do |c|
              { 'label' => c.label, 'expected' => c.expected.text, 'actual' => c.actual.text,
                'span' => span_hash(c.span) }.merge(c.extras)
            end
          }
        when ComparatorError
          { 'kind' => 'comparator', 'line' => line, 'anchor' => anchor, 'message' => error.message }
        when ReturnShapeError
          { 'kind' => 'return-shape', 'line' => line, 'anchor' => anchor, 'message' => error.message }
        when UnexpectedPassError
          { 'kind' => 'unexpected-pass', 'line' => line, 'anchor' => anchor, 'message' => error.message }
        else
          { 'kind' => 'thrown', 'line' => line, 'anchor' => anchor }
        end
      end

      # The example's first line in this oath, as the run result has it: a step a
      # reference block spliced in has its line in another document.
      def first_line(planned)
        step = planned.steps.find { |s| s.doc_path.nil? } || planned.steps.first
        step ? step.match_span.start_line : 0
      end

      # Run all examples and return the four-artifact bundle. Port of runConformance.
      # +release_context+ releases what each example's state acquired (ADR 0021).
      # +levels+ is the bundle's diagnostics.json, if it has one: the level per
      # configurable diagnostic, as Plan.plan takes it.
      def run_conformance(doc, registry, create_context, parameter_types = [], workspace = nil,
                          release_context: nil, levels: {})
        # No resolve_image: the comparator gets the planned path, as every port's does.
        execution = Plan.plan(doc, registry, workspace || Reference.empty_workspace, levels)
        observed = Hash.new { |h, k| h[k] = [] }
        observer = ->(o) { observed[o.example_index] << o }
        queue = Execute.collect_examples(execution, create_context: create_context,
                                                    release_context: release_context, observer: observer)

        trace_examples = queue.each_with_index.map do |queued, k|
          outcome = 'pass'
          released = []
          begin
            queued.run.call
          rescue StandardError => e
            outcome = 'fail'
            released = Release.read(e)
          end

          planned = execution.examples[k]
          obs_list = observed[k]
          steps = planned.steps.each_with_index.map do |step, i|
            ordinal = i + 1
            matches = obs_list.select { |x| x.ordinal == ordinal }
            observation = matches.find { |m| m.outcome == 'fail' } || matches.last
            step_outcome = observation ? observation.outcome : 'skipped'
            step_dict = {
              'exampleName' => queued.name,
              'ordinal' => ordinal,
              'stepText' => step.text,
              'matchedExpression' => step.step_def.expression,
              'contextKey' => { 'exampleName' => queued.name,
                                'stepFile' => file_stem(step.step_def.expression_source_file) },
              'outcome' => step_outcome
            }
            step_dict['failure'] = to_failure_artifact(observation&.error, step.match_span) if step_outcome == 'fail'
            step_dict
          end

          trace = { 'name' => queued.name, 'outcome' => outcome, 'steps' => steps }
          unless released.empty?
            line = first_line(planned)
            trace['releaseFailures'] = released.map do |r|
              { 'kind' => 'thrown', 'line' => line, 'message' => r.message }
            end
          end
          trace
        end

        {
          doc: to_doc_artifact(doc),
          registry: to_registry_artifact(registry, parameter_types),
          plan: to_plan_artifact(execution),
          trace: { 'examples' => trace_examples }
        }
      end
    end
  end
end
