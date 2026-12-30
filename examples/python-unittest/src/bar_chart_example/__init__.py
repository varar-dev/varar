BAR = 16
GAP = 8
UNIT = 8


def bar_chart(values: list[int]) -> str:
    """A bar per value, as an SVG document."""
    width = GAP + len(values) * (BAR + GAP)
    height = GAP + max(0, *values) * UNIT + GAP
    bars = "".join(
        f'  <rect x="{GAP + i * (BAR + GAP)}" y="{height - GAP - value * UNIT}"'
        f' width="{BAR}" height="{value * UNIT}" fill="#2662a8"/>\n'
        for i, value in enumerate(values)
    )
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}">\n{bars}</svg>\n'
