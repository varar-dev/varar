# frozen_string_literal: true

require 'varar/core/cell_diff'
require 'varar/core/media_type'

module Varar
  module Core
    # The comparator port (ADR 0023). Varar compares no images itself: a
    # project registers a comparator for a media type, and the core hands it
    # the image the oath points at and whatever the sensor returned, untouched.
    # Pure — the core opens no file; the comparator does all the reading.
    # Port of comparator.ts.

    # The image an oath points at, as a comparator gets it. +target+ is what
    # the oath says; +path+ is the file to read — the shell resolved it;
    # +media_type+ comes from the file name.
    ImageReference = Data.define(:target, :path, :media_type, :alt, :title) do
      def initialize(target:, path:, media_type:, alt:, title: nil)
        super
      end
    end

    # A comparator as a step file registered it: the media type (`image/png`)
    # or whole type (`image/*`) it compares, and where. +compare+ is called
    # with (ImageReference, returned) and answers nil when the two are the
    # same image, or a mismatch: anything with `summary`, `actual` and an
    # optional `difference`, where the last two have `media_type` and `bytes`.
    # The core reads an answer by its methods, so it defines no class an
    # author would have to take from it.
    ComparatorRegistration = Data.define(:media_type, :compare, :source_file, :source_line) do
      def initialize(media_type:, compare:, source_file: nil, source_line: nil)
        super
      end

      # Where it was registered, as error messages print it.
      def at
        source_file.nil? ? '<unknown>' : "#{source_file}:#{source_line || 0}"
      end
    end

    # The project's comparator wiring is wrong: none registered for the media
    # type, an image that is not a file in the project, an answer that is no
    # answer. An author mistake, not a difference between two images.
    class ComparatorError < StandardError; end

    # The expected side of an image cell: the file in the oath, which nobody
    # has read.
    ImageFile = Data.define(:path, :media_type)

    # The label an image cell carries.
    IMAGE_LABEL = 'image'

    module Comparators
      module_function

      MEDIA_TYPE_PATTERN = %r{\A[a-z0-9][a-z0-9!\#$&^_.+-]*/(\*|[a-z0-9][a-z0-9!\#$&^_.+-]*)\z}

      def media_type_pattern?(pattern)
        pattern.is_a?(String) && MEDIA_TYPE_PATTERN.match?(pattern)
      end

      # The comparator for a media type: the exact one, else the whole type's.
      def find_comparator(comparators, media_type)
        wildcard = "#{media_type[0...(media_type.index('/') || media_type.length)]}/*"
        comparators.find { |c| c.media_type == media_type } ||
          comparators.find { |c| c.media_type == wildcard }
      end

      # Turn a comparator's answer into the cell it describes, or nil when the
      # comparator found no difference. The executor calls the comparator;
      # everything after the call is here, and pure.
      def image_mismatch(answer, expected, cell_path, cell_span, comparator, oath_path)
        return nil if answer.nil?

        unless answer?(answer)
          raise ComparatorError,
                "the comparator for #{comparator.media_type} must answer nil, or a mismatch with a " \
                '`summary`, an `actual` and optionally a `difference`, where `actual` and `difference` ' \
                'have a `media_type` and `bytes`'
        end

        file = lambda do |role, content|
          FileContent.new(path: produced_path(oath_path, cell_span, role, content.media_type),
                          media_type: content.media_type, bytes: content.bytes.b)
        end
        actual = file.call('actual', answer.actual)
        pictured = answer.respond_to?(:difference) ? answer.difference : nil
        CellMismatch.new(
          label: IMAGE_LABEL,
          span: cell_span,
          expected: Side.new(value: ImageFile.new(path: cell_path, media_type: expected.media_type),
                             text: expected.target),
          actual: Side.new(value: actual, text: actual.path),
          difference: Difference.new(summary: answer.summary,
                                     file: pictured && file.call('difference', pictured))
        )
      end

      def no_comparator_error(expected)
        ComparatorError.new(
          "no comparator is registered for #{expected.media_type} (#{expected.target}): " \
          'Varar compares no images itself, so the project registers one'
        )
      end

      def answer?(answer)
        return false unless answer.respond_to?(:summary) && answer.summary.is_a?(String)
        return false unless answer.respond_to?(:actual) && content?(answer.actual)

        pictured = answer.respond_to?(:difference) ? answer.difference : nil
        pictured.nil? || content?(pictured)
      end

      def content?(value)
        value.respond_to?(:media_type) && value.media_type.is_a?(String) &&
          value.respond_to?(:bytes) && value.bytes.is_a?(String)
      end

      # Where a file the run produces goes, relative to the project.
      def produced_path(oath_path, span, role, media_type)
        ".varar/artifacts/#{oath_path}/#{span.start_line}-#{role}.#{MediaTypes.extension_of(media_type)}"
      end
    end
  end
end
