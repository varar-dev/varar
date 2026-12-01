from varar import steps

param, stimulus, sensor = steps(lambda: {})


# `kg` is glued to the parameter: in a sentence it is part of the word `5kg`.
@stimulus("it weighs {int}kg")
def _(state, n):
    pass


# `(s)` may be absent, so the sentence's word is `cucumber` or `cucumbers`.
@stimulus("I have {int} cucumber(s) in my belly")
def _(state, n):
    pass


# Only one of `red` and `green` is ever in the sentence.
@stimulus("the light is red/green")
def _(state):
    pass


# Matches inside `blog in`: an expression is not anchored to word boundaries.
@stimulus("log in")
def _(state):
    pass


@stimulus("the café serves {int} crêpes today")
def _(state, n):
    pass


# No word at all to recognise it by.
@stimulus("{int}%")
def _(state, n):
    pass
