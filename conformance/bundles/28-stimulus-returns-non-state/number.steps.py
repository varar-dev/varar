from varar import steps

# A stimulus returns the complete next state (a dict), or nothing. A number is
# neither, and must fail the step with ReturnShapeError rather than become the
# state the next step reads (#172).
param, stimulus, sensor = steps(lambda: {"a": 0})


@stimulus("I return the number 42 as the state")
def _(state):
    return 42
