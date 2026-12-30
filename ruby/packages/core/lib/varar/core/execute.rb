# frozen_string_literal: true

require 'varar/core/span'
require 'varar/core/cell_diff'
require 'varar/core/comparator'
require 'varar/core/doc_string_diff'
require 'varar/core/param_diff'
require 'varar/core/failure_anchor'
require 'varar/core/release'

module Varar
  module Core
    # Raised when an expected-to-fail example passes unexpectedly.
    class UnexpectedPassError < StandardError
      def initialize(message = 'expected the example to fail, but it passed')
        super
      end
    end

    # Per-step outcome emitted to the optional observer.
    StepObservation = Data.define(:example_name, :example_index, :ordinal, :step_file, :outcome, :error) do
      def initialize(example_name:, example_index:, ordinal:, step_file:, outcome:, error: nil)
        super
      end
    end

    # A named, runnable example returned by collect_examples.
    QueuedExample = Data.define(:name, :run)

    # Execute an ExecutionPlan: route stimulus/sensor returns, replace immutable
    # state, compare sensor returns via the diff helpers, invert expected
    # failures. Handlers are user callbacks (sync). Port of execute.ts.
    module Execute
      module_function

      # Collect all examples into an ordered Array of QueuedExamples.
      def collect_examples(plan, create_context:, release_context: nil, observer: nil, reporter: nil,
                           resolve_image: nil)
        queue = []
        sink = ->(name, run, _info) { queue << QueuedExample.new(name: name, run: run) }
        execute_plan(plan, sink: sink, create_context: create_context, release_context: release_context,
                           observer: observer, reporter: reporter, resolve_image: resolve_image)
        queue
      end

      # The context ports (ADR 0021):
      #
      # - +create_context+ is `(step_file, scope) -> state`, called lazily once
      #   per (example, step file). A factory that raises fails the step that
      #   needed its state.
      # - +release_context+ is `(step_file, state, failure, scope) -> errors`,
      #   its counterpart: called once per example for every step file whose
      #   factory was called — also when that factory raised, with state nil —
      #   after the last step, whatever happened, last created first. `failure`
      #   is what failed the example (nil when it passed), decided before any
      #   release runs. A release reports its errors by returning them (so every
      #   resource is released even when one fails) or by raising; either way
      #   they are reported IN ADDITION to the example's own failure.
      #
      # `scope` is a fresh, opaque object per example run, so a shell that
      # remembers what a factory acquired can tell one example's resources from
      # another's. The core never reads it.
      #
      # +resolve_image+ is `(path) -> path`: it turns an image's path from the
      # workspace root into the path a comparator can open (ADR 0023). The core
      # resolves nothing against a filesystem; a shell that knows where the
      # project is does. Without it a comparator gets the path as planned.
      def execute_plan(plan, sink:, create_context:, release_context: nil, observer: nil, reporter: nil,
                       resolve_image: nil)
        plan.diagnostics.each { |d| reporter.call(d) } if reporter
        ports = { create: create_context || ->(_file, _scope) { {} }, release: release_context,
                  resolve_image: resolve_image }
        oath_path = plan.doc.path

        plan.examples.each_with_index do |ex, example_index|
          seen_lines = {}
          ex.steps.each { |s| seen_lines[s.match_span.start_line] = true }
          info = { lines: seen_lines.keys }
          sink.call(ex.name, build_run(ex, example_index, ports, observer, oath_path), info)
        end
      end

      def build_run(ex, example_index, ports, observer, oath_path)
        lambda do
          state_by_file = {}
          # The step files whose factory was called, in order — including one
          # whose factory raised, which may still have acquired something.
          created = []
          scope = Object.new
          last_return = nil
          thrown = nil

          ex.steps.each_with_index do |step, i|
            file = step.step_def.expression_source_file

            extra = []
            if step.data_table
              extra << ([step.data_table.header.cells] + step.data_table.rows.map(&:cells))
            elsif step.doc_string
              extra << step.doc_string.content
            end

            begin
              # The image block after the step (ADR 0023) is the handler's last
              # argument. A target that is no file in the project fails the step.
              image = step.image && image_reference(step.image, ports[:resolve_image])
              extra << image if image
              # A factory that raises fails the step that needed its state.
              unless created.include?(file)
                created << file
                state_by_file[file] = ports[:create].call(file, scope)
              end
              state = state_by_file[file]
              returned = step.step_def.handler.call(state, *step.args, *extra)
              last_return = returned
              case step.step_def.kind
              when 'stimulus'
                # Full replacement: the returned Hash IS the next state. There is
                # no merge — a return with fewer keys shrinks the state. nil is a
                # no-op; any other type is a contract violation.
                #
                # The state is the author's own value, handed back untouched: we
                # do not freeze it. Whether it is immutable is the author's call.
                unless returned.nil?
                  unless returned.is_a?(Hash)
                    raise ReturnShapeError,
                          'a stimulus must return the complete next state, ' \
                          'or nothing to leave it unchanged'
                  end

                  state = returned
                  state_by_file[file] = state
                end
              when 'sensor'
                compare_sensor_return(step, returned, extra, image, oath_path) if ex.row_checks.nil?
              else
                raise ReturnShapeError, "unknown step kind: #{step.step_def.kind}"
              end
            rescue StandardError => e
              augmented = augment_stack(e, step, oath_path)
              observer&.call(observation(ex, example_index, i + 1, file, 'fail', augmented))
              thrown = augmented
              break
            end

            observer&.call(observation(ex, example_index, i + 1, file, 'pass'))
          end

          # Header-bound row checks (after all steps).
          if thrown.nil? && ex.row_checks && !ex.row_checks.empty?
            # Like a slotted sensor, a header-bound row step must answer the row
            # it is bound to: no return means nothing was compared.
            row_error = if last_return.nil?
                          ReturnShapeError.new('a header-bound row step must return a row object ' \
                                               'with one value per bound cell, got nothing')
                        end
            bad = CellDiffs.compare_row(last_return, ex.row_checks)
            if row_error || !bad.empty?
              last_step = ex.steps.last
              augmented = augment_stack(row_error || CellMismatchError.new(bad), last_step, oath_path)
              observer&.call(observation(ex, example_index, ex.steps.length,
                                         last_step.step_def.expression_source_file, 'fail', augmented))
              thrown = augmented
            end
          end

          failure = verdict(ex, thrown, oath_path)
          release_errors = release_all(ports[:release], created, state_by_file, failure, scope)
          if failure
            Release.attach(failure, release_errors) unless release_errors.empty?
            raise failure
          end
          raise ReleaseError, release_errors unless release_errors.empty?
        end
      end

      # The example's verdict, decided before release: the error it will raise,
      # or nil when it passed (an expected failure that happened passed).
      def verdict(ex, thrown, oath_path)
        return thrown unless ex.expected_outcome == 'fail'

        if thrown.nil?
          error = UnexpectedPassError.new
          last = ex.steps.last
          return last ? augment_stack(error, last, oath_path) : error
        end
        return thrown if ex.expected_error_message && !thrown.message.include?(ex.expected_error_message)

        nil
      end

      # Release every state that was created, last first (ADR 0021). One
      # release that fails does not stop the others; every error is returned.
      def release_all(release_context, created, state_by_file, failure, scope)
        return [] if release_context.nil?

        created.reverse.flat_map do |file|
          Array(release_context.call(file, state_by_file[file], failure, scope))
        rescue StandardError => e
          [e]
        end
      end

      # Sensor slot contract: zero slots + a return is a mistake; one slot IS
      # the return; two+ is a positional array. With one or more slots the
      # return is REQUIRED — returning nothing used to skip the comparison
      # silently, so a typo turned an assertion into a no-op. Raises the
      # appropriate diff error.
      def compare_sensor_return(step, returned, extra, image, oath_path)
        slot_count = step.args.length + extra.length
        if slot_count.zero?
          return if returned.nil?

          raise ReturnShapeError, 'this sensor has no parameters, data table or doc string — ' \
                                  'nothing to compare a return value against (raise to fail, return nothing to pass)'
        end

        if returned.nil?
          raise ReturnShapeError,
                "a sensor with #{slot_count} slot(s) must return one value per slot, got nothing"
        end

        if slot_count == 1
          slots = [returned]
        else
          unless returned.is_a?(Array)
            raise ReturnShapeError,
                  "a sensor with #{slot_count} slots must return a list of " \
                  "#{slot_count} values, got #{returned.class}"
          end
          unless returned.length == slot_count
            raise ReturnShapeError,
                  "sensor return must have #{slot_count} element(s), got #{returned.length}"
          end

          slots = returned
        end

        inline_returned = slots[0...step.args.length]
        # The text each parameter matched, sliced at plan time from the
        # document the step was written in — which, for a step spliced in by
        # a reference block, is not plan.doc.
        param_diffs = ParamDiff.compare_params(inline_returned, step.args, step.param_spans, step.param_texts,
                                               step.formats)
        raise CellMismatchError, param_diffs unless param_diffs.empty?

        if step.data_table
          bad = CellDiffs.compare_table(slots[step.args.length], step.data_table)
          raise CellMismatchError, bad unless bad.empty?
        elsif step.doc_string
          diff = DocStringDiffs.compare_doc_string(slots[step.args.length], step.doc_string.content,
                                                   step.doc_string.span)
          raise CellMismatchError, [diff] unless diff.nil?
        elsif image
          compare_image(slots[step.args.length], image, step.image, oath_path)
        end
      end

      # Hand the image the oath points at, and what the sensor returned for it,
      # to the project's comparator. Varar compares no images itself.
      def compare_image(returned, image, planned, oath_path)
        comparator = planned.comparator
        raise Comparators.no_comparator_error(image) if comparator.nil?

        answer = comparator.compare.call(image, returned)
        mismatch = Comparators.image_mismatch(answer, image, planned.path, planned.span, comparator, oath_path)
        raise CellMismatchError, [mismatch] unless mismatch.nil?
      end

      # The image as a comparator (or a stimulus) gets it. An image block's
      # target is a file beside varar.config.json or below it, with an
      # extension that says what it is; anything else fails the step.
      def image_reference(image, resolve)
        if image.path.nil?
          name = image.target[((image.target.rindex('/') || -1) + 1)..]
          raise ComparatorError,
                "#{image.target} is not a file beside the oath: an image block's target must be a " \
                "relative path, such as ./images/#{name.empty? ? 'welcome.png' : name}"
        end
        if image.path == '..' || image.path.start_with?('../')
          raise ComparatorError,
                "#{image.target} is outside the project: an image block's target must be a file " \
                'beside varar.config.json or below it'
        end
        if image.media_type.nil?
          raise ComparatorError, "cannot tell the media type of #{image.target} from its extension"
        end

        ImageReference.new(target: image.target, path: resolve ? resolve.call(image.path) : image.path,
                           media_type: image.media_type, alt: image.alt, title: image.title)
      end

      def observation(ex, example_index, ordinal, file, outcome, error = nil)
        StepObservation.new(example_name: ex.name, example_index: example_index, ordinal: ordinal,
                            step_file: file, outcome: outcome, error: error)
      end

      # In TS this injects a synthetic `at <text> (path:line:col)` frame for
      # editor navigation. Ruby has no writable stack text to splice into, so
      # it records the anchor structurally instead — the failing step's span
      # (or the first mismatched cell's), which Failures.to_failure reads back
      # so a renderer underlines the step and not its whole line.
      def augment_stack(error, step, _var_path)
        FailureAnchor.attach_anchor(error, FailureAnchor.failure_anchor(error, step.match_span))
        # A step spliced in by a reference block has spans in the document it
        # was WRITTEN in, so the payload must name that file — otherwise a
        # renderer points at the running oath's line N, some other sentence.
        FailureAnchor.attach_doc_path(error, step.doc_path) if step.doc_path
        error
      end
    end
  end
end
