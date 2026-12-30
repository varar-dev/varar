"""doc_string_diff.py — port of typescript/packages/core/src/doc-string-diff.ts.

Pure comparison of a doc-string step's return value against the fence body.
"""
from __future__ import annotations

import json
import re
from typing import Any

from varar_core.cell_diff import CellMismatch, ReturnShapeError, Side
from varar_core.span import Span

# The label a doc-string cell carries, so its mismatch message reads
# ``doc string: expected … but was …``.
DOC_STRING_LABEL = "doc string"


def _quote(s: str) -> str:
    """Render *s* the way JSON.stringify does in the TypeScript port.

    Every port quotes doc-string cells identically (Java/Rust/Go use a
    hand-rolled quote(), Ruby uses String#inspect) because the message text is
    matched by substring in an ``error`` fence — a port that quotes differently
    fails an oath its siblings pass. Python's repr would emit single quotes.
    """
    return json.dumps(s)


_FENCE_LINE = re.compile(r"^ {0,3}(```|~~~)", re.MULTILINE)


def _fits_fence(content: str) -> bool:
    """Whether a fenced block can hold this content as written: every line ends
    with a newline, and none could be read as the closing fence."""
    return (content == "" or content.endswith("\n")) and _FENCE_LINE.search(content) is None


def compare_doc_string(
    returned: Any,
    content: str,
    span: Span,
) -> CellMismatch | None:
    """Compare a doc-string step's return against the fence body.

    A doc string is ONE CELL, compared whole, so a difference is an ordinary
    CellMismatch and the executor raises the same CellMismatchError as any other
    cell. The two texts are JSON-quoted; the values are the strings themselves: a doc string routinely differs
    only in whitespace, and bare text would render a missing trailing newline as
    no difference at all.

    - ``None``    → no check (returns None)
    - equal str   → returns None (pass)
    - unequal str → returns a CellMismatch labelled "doc string"
    - non-string  → raises ReturnShapeError
    """
    if returned is None:
        return None
    if not isinstance(returned, str):
        raise ReturnShapeError(
            f"expected a doc string (string), got {type(returned).__name__}"
        )
    if returned == content:
        return None
    return CellMismatch(
        label=DOC_STRING_LABEL,
        span=span,
        expected=Side(value=content, text=_quote(content)),
        actual=Side(value=returned, text=_quote(returned)),
        replacement=returned if _fits_fence(returned) else None,
    )
