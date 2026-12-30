from varar import ImageContent, ImageMismatch, comparator, steps

param, stimulus, sensor = steps(lambda: {"shape": ""})

CORNERS = {"circle": 0, "triangle": 3, "square": 4}


@stimulus("I draw a {emph}")
def _(state, shape):
    return {"shape": shape}


# The image block is the handler's last argument.
@stimulus("I trace this:")
def _(state, image):
    return {"shape": image.alt}


# One slot, the image: the return IS the drawing.
@sensor("It looks like this:")
def _(state, image):
    return state["shape"]


@sensor("As a bitmap it looks like this:")
def _(state, image):
    return state["shape"]


@sensor("As a photo it looks like this:")
def _(state, image):
    return state["shape"]


# Two slots: the parameter, then the image.
@sensor("It has {int} corners and looks like this:")
def _(state, corners, image):
    return [CORNERS[state["shape"]], state["shape"]]


# A slot with nothing returned for it.
@sensor("I forget what it looks like:")
def _(state, image):
    return None


# No picture of the difference.
@comparator("image/svg+xml")
def _(expected, drawn):
    if drawn == expected.alt:
        return None
    return ImageMismatch(
        summary=f"a {drawn}, not a {expected.alt}",
        actual=ImageContent("image/svg+xml", str(drawn).encode()),
    )


# With a picture of the difference.
@comparator("image/png")
def _(expected, drawn):
    if drawn == expected.alt:
        return None
    return ImageMismatch(
        summary=f"a {drawn}, not a {expected.alt}",
        actual=ImageContent("image/png", str(drawn).encode()),
        difference=ImageContent("image/png", f"{expected.alt} / {drawn}".encode()),
    )
