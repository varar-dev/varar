# frozen_string_literal: true

module Varar
  # What a comparator answers with when two images differ (ADR 0023).
  #
  #   comparator('image/png') do |expected, returned|
  #     unless same?(expected.path, returned)
  #       Varar::ImageMismatch.new(
  #         summary: '128 of 4480 pixels differ',
  #         actual: Varar::ImageContent.new(media_type: 'image/png', bytes: returned)
  #       )
  #     end
  #   end

  # An image a comparator hands back: what it is, and its bytes (a String).
  ImageContent = Data.define(:media_type, :bytes)

  # +summary+ says how the two differ, in words. +actual+ is the image the
  # sensor returned, as a file Varar can write — it is what the image in the
  # oath would have to become. +difference+ is an optional picture of how the
  # two differ.
  ImageMismatch = Data.define(:summary, :actual, :difference) do
    def initialize(summary:, actual:, difference: nil)
      super
    end
  end
end
