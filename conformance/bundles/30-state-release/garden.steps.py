from varar import steps

# A second step file, created after the house in its example, so released
# before it. Its gate jams, and the order of the example's release failures
# shows which was released first.


class Gate:
    jammed = False

    def __enter__(self) -> "Gate":
        return self

    def __exit__(self, *_exc) -> None:
        if self.jammed:
            raise RuntimeError("the gate jammed")


# A factory that takes no argument: it does not need the run context.
def garden():
    with Gate() as gate:
        yield {"gate": gate}


_param, stimulus, _sensor = steps(garden)


@stimulus("I plant a garden with a jammed gate")
def _(state):
    state["gate"].jammed = True
