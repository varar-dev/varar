from pathlib import Path

from varar import ImageContent, ImageMismatch, comparator


# Varar compares no images itself. This is the project's comparator for SVG:
# it reads the image the oath points at and compares it, as text, with the SVG
# a sensor returned. When they differ it hands back what the sensor drew;
# Varar writes that under .varar/artifacts/ and names it in the run result.
@comparator("image/svg+xml")
def _(expected, returned):
    if not isinstance(returned, str):
        raise TypeError("a sensor followed by an SVG must return the SVG as text")
    actual = ImageContent("image/svg+xml", returned.encode())
    baseline = Path(expected.path)
    if not baseline.is_file():
        return ImageMismatch("there is no such image yet", actual)
    want = baseline.read_text(encoding="utf-8")
    if want == returned:
        return None

    want_lines, got_lines = want.split("\n"), returned.split("\n")
    line = next(
        (i for i, text in enumerate(got_lines) if i >= len(want_lines) or text != want_lines[i]),
        len(got_lines),
    )
    return ImageMismatch(f"differs from line {line + 1}", actual)
