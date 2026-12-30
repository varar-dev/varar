require "varar"

steps do
  sensor("It looks like this:") { |_state, _image| "square" }

  # Registered first, and still not the one a PNG gets.
  comparator("image/*") do |_expected, _drawn|
    Varar::ImageMismatch.new(
      summary: "compared by image/*",
      actual: Varar::ImageContent.new(media_type: "image/gif", bytes: "square")
    )
  end

  comparator("image/png") do |_expected, _drawn|
    Varar::ImageMismatch.new(
      summary: "compared by image/png",
      actual: Varar::ImageContent.new(media_type: "image/png", bytes: "square")
    )
  end
end
