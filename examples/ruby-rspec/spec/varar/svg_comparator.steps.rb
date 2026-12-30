# frozen_string_literal: true

require 'varar'

# Varar compares no images itself. This is the project's comparator for SVG:
# it reads the image the oath points at and compares it, as text, with the SVG
# a sensor returned. When they differ it hands back what the sensor drew;
# Varar writes that under .varar/artifacts/ and names it in the run result.
steps do
  comparator('image/svg+xml') do |expected, returned|
    raise TypeError, 'a sensor followed by an SVG must return the SVG as text' unless returned.is_a?(String)

    actual = Varar::ImageContent.new(media_type: 'image/svg+xml', bytes: returned)
    baseline = File.file?(expected.path) ? File.read(expected.path, encoding: 'UTF-8') : nil
    if baseline.nil?
      Varar::ImageMismatch.new(summary: 'there is no such image yet', actual: actual)
    elsif baseline != returned
      want = baseline.split("\n", -1)
      got = returned.split("\n", -1)
      line = got.each_index.find { |i| got[i] != want[i] } || got.length
      Varar::ImageMismatch.new(summary: "differs from line #{line + 1}", actual: actual)
    end
  end
end
