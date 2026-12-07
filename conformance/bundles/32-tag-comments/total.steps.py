from varar import steps

# Tags change what is selected, never what runs: these steps only add up.
param, stimulus, sensor = steps(lambda: {"total": 0})


@stimulus("I add {int}")
def _(state, n):
    return {"total": state["total"] + n}


@sensor("The total is {int}")
def _(state, n):
    return state["total"]


@sensor("I add amount and expect total")
def _(state, row=None):
    total = state["total"] + int(row["amount"])
    return {"amount": row["amount"], "total": str(total)}
