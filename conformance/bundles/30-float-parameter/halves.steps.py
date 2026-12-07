from varar import steps

# The built-in {float}: a whole number, a negative fraction and an exponent
# all match it, and arrive as floats.
_param, _stimulus, sensor = steps()


@sensor("Half of {float} is {float}.")
def _(state, x, _half):
    return [x, x / 2]
