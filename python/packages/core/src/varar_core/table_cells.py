"""
Parse a Markdown/Gherkin table row into trimmed cells and per-cell source spans.

Port of: typescript/packages/core/src/table-cells.ts

UTF-16 rule: all offsets (including line_start_offset and emitted Span offsets)
count UTF-16 code units, matching JavaScript's native string indexing so that
span values are identical between the TS and Python implementations.
"""

from varar_core.span import SourceIndex, Span, index, span_at, utf16_len, to_utf16_offset


def parse_row_cells(
    line_text: str,
    line_start_offset: int,
    source: str | SourceIndex,
) -> tuple[tuple[str, ...], tuple[Span, ...]]:
    """Split a ``| a | b |`` table row into trimmed cells and per-cell spans.
    The outer pipes and any indentation are optional, per GFM.

    Parameters
    ----------
    line_text:
        The raw text of the row (e.g. ``"| a | b |"``).
    line_start_offset:
        UTF-16 offset of the first character of *line_text* within *source*.
    source:
        The full document source, or its :func:`~varar_core.span.index` (used
        to compute line/column coordinates). A caller parsing many rows of one
        source passes the index, built once.

    Returns
    -------
    (cells, cell_spans)
        *cells* — tuple of trimmed cell strings.
        *cell_spans* — tuple of :class:`~var.span.Span` objects, one per cell,
        with ``start_offset``/``end_offset`` in UTF-16 units pointing at the
        trimmed cell text within *source*.
    """
    idx = source if isinstance(source, SourceIndex) else index(source)
    inner, inner_start_cp = _inner_row(line_text)
    # Code points to UTF-16 (matters only when an astral char precedes the row).
    inner_start_u16 = to_utf16_offset(line_text, inner_start_cp)

    cells: list[str] = []
    cell_spans: list[Span] = []
    cursor = 0  # running UTF-16 position within inner

    for seg in inner.split("|"):
        trimmed = seg.strip()
        # Number of leading-whitespace UTF-16 units (whitespace is always BMP,
        # but use utf16_len for correctness and symmetry with the TS port).
        leading = utf16_len(seg) - utf16_len(seg.lstrip())
        abs_start = line_start_offset + inner_start_u16 + cursor + leading
        cells.append(trimmed)
        cell_spans.append(
            span_at(idx, abs_start, abs_start + utf16_len(trimmed))
        )
        cursor += utf16_len(seg) + 1  # +1 for the '|' delimiter itself

    return (tuple(cells), tuple(cell_spans))


def column_count(line_text: str) -> int:
    """The number of cells :func:`parse_row_cells` finds in *line_text*."""
    return len(_inner_row(line_text)[0].split("|"))


def _inner_row(line_text: str) -> tuple[str, int]:
    """The row without its indentation and without the one outer pipe each end
    may have, and the code-point offset it starts at."""
    start = len(line_text) - len(line_text.lstrip())
    if line_text.startswith("|", start):
        start += 1
    return line_text[start:].rstrip().removesuffix("|"), start
