from varar import ImageContent, ImageMismatch, comparator, steps

param, stimulus, sensor = steps()


@sensor("It looks like this:")
def _(state, image):
    return "square"


# Registered first, and still not the one a PNG gets.
@comparator("image/*")
def _(expected, drawn):
    return ImageMismatch("compared by image/*", ImageContent("image/gif", b"square"))


@comparator("image/png")
def _(expected, drawn):
    return ImageMismatch("compared by image/png", ImageContent("image/png", b"square"))
