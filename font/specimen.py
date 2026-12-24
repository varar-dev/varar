"""Writes specimen.html from specimen.template.html, with the built font inlined."""

import base64
from pathlib import Path

from build import HI, L, P, U, V_, X

HERE = Path(__file__).parent


def path(shape, fill):
    """SVG path for a shape, with y flipped from font to screen coordinates."""
    shape = shape.simplify(0.1)
    polygons = [shape] if shape.geom_type == "Polygon" else shape.geoms
    out = []
    for polygon in polygons:
        if polygon.area <= 200:
            continue
        d = "".join(
            "M" + " ".join(f"{x:.1f} {700 - y:.1f}" for x, y in ring.coords[:-1]) + "z"
            for ring in [polygon.exterior, *polygon.interiors]
        )
        out.append(f'<path fill="{fill}" fill-rule="evenodd" d="{d}"/>')
    return "".join(out)


def exploded_r():
    """The letter R pulled apart into the strokes it is built from."""
    stave = V_(X)
    bow = U(P((X, HI + 37), (330, 505), (X, 335)))
    leg = U(L((165, 385), (338, 0), 0, 1))
    gap = 12
    return (
        path(stave, "#fff")
        + path(bow.difference(stave.buffer(gap)), "#ffc800")
        + path(leg.difference(stave.buffer(gap)).difference(bow.buffer(gap)), "#d3201f")
    )


if __name__ == "__main__":
    font = base64.b64encode((HERE / "VararStave-Bold.woff2").read_bytes()).decode()
    html = (HERE / "specimen.template.html").read_text(encoding="utf-8")
    html = html.replace("@@R@@", exploded_r()).replace("@@FONT@@", font)
    (HERE / "specimen.html").write_text(html, encoding="utf-8")
