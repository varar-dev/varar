from bar_chart_example import bar_chart
from varar import steps

param, stimulus, sensor = steps(lambda: {"sales": []})


@stimulus("Sales were {int}, {int} and {int}")
def _(state, a, b, c):
    return {"sales": [a, b, c]}


# The image after the sentence is this sensor's one slot: it returns the chart
# it drew, and the comparator registered for SVG decides whether it is the one
# in the oath.
@sensor("The chart looks like this:")
def _(state, image):
    return bar_chart(state["sales"])
