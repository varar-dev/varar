from varar import RunContext, steps

# Every acquire and release, in order, for the last example to read. Module
# scope on purpose: it must outlive the examples it records.
log: list[str] = []
_houses = 0
_collapse_next = False


class Jammed(Exception):
    """An opening that would not close."""


class HouseFellDown(Exception):
    """The factory gave up half-way through building."""


class Opening:
    """A door or a window: a context manager, released when its ``with`` block
    exits. Its release sees what failed the example through the run context. A
    jammed one is still logged as released, then raises."""

    def __init__(self, house: int, name: str, run: RunContext) -> None:
        self.house = house
        self.name = name
        self.run = run
        self.jammed = False

    def __enter__(self) -> "Opening":
        log.append(f"house {self.house}: acquire {self.name}")
        return self

    def __exit__(self, _type, exc, _tb) -> None:
        # The run context learns of a failure only once the example's steps
        # are done. A factory that raises while it builds unwinds through this
        # `with` before that, so it is the exception passing through here —
        # unless that is just another opening jamming on its way out.
        seen = self.run.failure
        if seen is None and exc is not None and not isinstance(exc, Jammed):
            seen = exc
        log.append(
            f"house {self.house}: release {self.name}"
            + ("" if seen is None else f", seeing: {seen}")
        )
        if self.jammed:
            raise Jammed(f"the {self.name} jammed")


def house(run: RunContext):
    global _houses, _collapse_next
    _houses += 1
    number = _houses
    with Opening(number, "door", run) as door:
        if _collapse_next:
            _collapse_next = False
            raise HouseFellDown(f"house {number} fell down")
        with Opening(number, "window", run) as window:
            yield {"door": door, "window": window, "painted": False}


_param, stimulus, sensor = steps(house)


@stimulus("I build a house")
def _(state):
    pass


@stimulus("I build a house with a jammed door")
def _(state):
    state["door"].jammed = True


@stimulus("I build a house with a jammed door and a jammed window")
def _(state):
    state["door"].jammed = True
    state["window"].jammed = True


# Replaces the state with a new value holding the same openings.
@stimulus("I paint the house")
def _(state):
    return {**state, "painted": True}


@stimulus("The next house falls down while it is built")
def _(state):
    global _collapse_next
    _collapse_next = True


@stimulus("The roof falls in")
def _(state):
    raise RuntimeError("the roof fell in")


@sensor("The house has {int} openings")
def _(state, n):
    return len([state["door"], state["window"]])


@sensor("The log reads:")
def _(state, text):
    return "\n".join(log) + "\n"
