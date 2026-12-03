from varar import steps

# The second stimulus returns nothing. The state it was handed must carry on to
# the sensor untouched, so "a" reads back 1. An executor that stored the
# "nothing" as the next state would read back 0 (#171).
param, stimulus, sensor = steps(lambda: {"a": 0})


@stimulus("I set a to 1")
def _(state):
    return {"a": 1}


@stimulus("I change nothing")
def _(state):
    return None


@sensor("Then a is {int}")
def _(state, a):
    return (state or {}).get("a", 0)
