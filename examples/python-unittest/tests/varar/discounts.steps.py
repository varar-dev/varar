from store_example import Store
from varar import steps

param, stimulus, sensor = steps(lambda: {"store": Store(), "code": "", "outcome": ""})


@stimulus("orders with {word}")
def _(state, code):
    return {**state, "code": code, "outcome": state["store"].order(code)}


@stimulus("cancels the order")
def _(state):
    state["store"].cancel(state["code"])
    return state


@sensor("the code is {word}.")
def _(state, expected):
    return state["outcome"]
