require "varar"

# An image block is the last slot of the step before it (ADR 0023). The
# comparators here decode nothing and open nothing: a "drawing" is a word, and
# it is the right one when it is the image's alt text.
corners = { "circle" => 0, "triangle" => 3, "square" => 4 }.freeze

steps(-> { { "shape" => "" } }) do
  stimulus("I draw a {emph}") { |_state, shape| { "shape" => shape } }

  # The image block is the handler's last argument.
  stimulus("I trace this:") { |_state, image| { "shape" => image.alt } }

  # One slot, the image: the return IS the drawing.
  sensor("It looks like this:") { |state, _image| state["shape"] }

  sensor("As a bitmap it looks like this:") { |state, _image| state["shape"] }

  sensor("As a photo it looks like this:") { |state, _image| state["shape"] }

  # Two slots: the parameter, then the image.
  sensor("It has {int} corners and looks like this:") do |state, _corners, _image|
    [corners[state["shape"]], state["shape"]]
  end

  # A slot with nothing returned for it.
  sensor("I forget what it looks like:") { |_state, _image| nil }

  # No picture of the difference.
  comparator("image/svg+xml") do |expected, drawn|
    unless drawn == expected.alt
      Varar::ImageMismatch.new(
        summary: "a #{drawn}, not a #{expected.alt}",
        actual: Varar::ImageContent.new(media_type: "image/svg+xml", bytes: drawn.to_s)
      )
    end
  end

  # With a picture of the difference.
  comparator("image/png") do |expected, drawn|
    unless drawn == expected.alt
      Varar::ImageMismatch.new(
        summary: "a #{drawn}, not a #{expected.alt}",
        actual: Varar::ImageContent.new(media_type: "image/png", bytes: drawn.to_s),
        difference: Varar::ImageContent.new(media_type: "image/png", bytes: "#{expected.alt} / #{drawn}")
      )
    end
  end
end
