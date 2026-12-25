from varar import steps

# A soft line break reads as a space: these steps match across wrapped lines,
# and a {string} that wraps captures its words joined by one space.
param, stimulus, sensor = steps(lambda: {"coach": ""})


@stimulus("agent joins with the agent link as {string}")
def _(state, coach):
    return {"coach": coach}


@sensor("the coach is {string}")
def _(state, coach):
    return state["coach"]
