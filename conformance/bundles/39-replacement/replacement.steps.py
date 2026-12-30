from varar import steps

# Every sensor returns the WRONG value on purpose. The golden pins each
# mismatched cell's `replacement` (ADR 0024): the exact text that would make
# the cell pass, or its absence when the core cannot write one.
param, stimulus, sensor = steps(lambda: {})
param("mark", r"[A-Z]\d")


@sensor("The shelf holds {int} books")
def _(state, count):
    return 6


@sensor("The title is {string}")
def _(state, title):
    return "Dune's end"


@sensor("The author is {string}")
def _(state, author):
    return 'the "other" Herbert'


@sensor("The motto is {string}")
def _(state, motto):
    return "\"Fear\" isn't it"


@sensor("Books of the genre {word} are here")
def _(state, genre):
    return "science"


# {mark} has no format, so its text is only a rendering.
@sensor("The shelf mark is {mark}")
def _(state, mark):
    return "B2"


@sensor("The blurb reads:")
def _(state, blurb):
    return "A girl and a sea.\n"


@sensor("The dedication reads:")
def _(state, dedication):
    return "For the planners."


# The first row's note would end the cell; the second row's is fine.
@sensor("The catalogue lists:")
def _(state, rows):
    return [["Dune", "first | of six"], ["Emma", "a classic"]]
