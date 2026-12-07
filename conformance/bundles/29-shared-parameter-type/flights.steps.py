from varar import steps

# Uses {airport}, which places.steps.py declares. Parameter types live in one
# registry for the whole project, so the name resolves here — and this file
# loads FIRST (bundles load their step files in name order), so the bundle
# also pins that a type may be declared after the steps that use it.
_param, stimulus, sensor = steps(lambda: {})


@stimulus("I fly to {airport}")
def _(state, dest):
    return {"dest": dest}


# The trailing "." is matched literally, so {word} captures just the code.
@sensor("The destination code is {word}.")
def _(state, expected):
    return state.get("dest")
