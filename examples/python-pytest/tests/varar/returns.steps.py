from pharmacy_example import Pharmacy
from varar import steps

param, stimulus, sensor = steps(lambda: {"pharmacy": Pharmacy(), "item": "", "order": None})


@stimulus("pharmacy has {int} boxes of {word} in stock")
def _(state, count, item):
    state["pharmacy"].add_stock(item, count)
    return {**state, "item": item}


@stimulus("orders {int} box")
def _(state, quantity):
    order = state["pharmacy"].place_order(item=state["item"], quantity=quantity)
    return {**state, "order": order}


@stimulus("returns it unopened")
def _(state):
    state["pharmacy"].return_order(state["order"])
    return state


@sensor("gets her money back")
def _(state):
    if not state["pharmacy"].is_refunded(state["order"]):
        raise AssertionError("expected a refund")


@sensor("pharmacy has {int} boxes left")
def _(state, expected):
    return state["pharmacy"].stock_of(state["item"])
