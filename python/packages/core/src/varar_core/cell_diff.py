"""cell_diff.py — port of typescript/packages/core/src/cell-diff.ts.

Pure functions and immutable types for comparing row/table step returns against
the authored Markdown cells.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Sequence

from varar_core.ast import Table
from varar_core.span import Span


@dataclass(frozen=True, slots=True)
class RowCheck:
    """One checked column of one header-bound row: the input the comparison needs."""

    column: str
    value: str   # the cell text, e.g. "9"
    span: Span   # the cell text's source range in the .md


@dataclass(frozen=True, slots=True)
class Side:
    """One side of a mismatched cell: the value that was compared, and that
    value in the oath's notation.

    ``fallback`` is True when ``text`` is only a rendering of last resort (a
    ``repr``): an adapter then shows the raw values rather than the text.
    """

    value: Any
    text: str
    fallback: bool = False


@dataclass(frozen=True, slots=True)
class FileContent:
    """A file the run produces: where it goes, relative to the project, what it
    is, and its bytes. The shell writes it (ADR 0023)."""

    path: str
    media_type: str
    bytes: bytes


@dataclass(frozen=True, slots=True)
class Difference:
    """How a cell's two sides differ, in words, and optionally as a file (a
    picture of the difference between two images)."""

    summary: str
    file: FileContent | None = None


@dataclass(frozen=True, slots=True)
class CellMismatch:
    """One CELL whose two sides differ — the atomic value a sensor checks
    against the document. A cell is a table cell, a header-bound row's cell, a
    value captured from a paragraph by an expression parameter, a doc string or
    an image; all land here. ``label`` names the cell (a header cell's text,
    ``cell N`` for an inline capture, ``doc string``, ``image``).
    """

    label: str
    span: Span
    expected: Side
    actual: Side
    difference: Difference | None = None
    # The exact text that, put at ``span``, would make this cell pass (ADR
    # 0024). Set only when the core knows it is in the oath's own notation: a
    # table cell, a doc string's content, a parameter rendered by its type's
    # ``format``. None for a fallback rendering, for an image (accepted by
    # copying a file), and for a text the cell cannot hold.
    replacement: str | None = None


_UNESCAPED_PIPE = re.compile(r"(^|[^\\])\|")


def fits_table_cell(text: str) -> bool:
    """Whether a table cell can hold this text as written: a cell reaches a
    step trimmed, ends at an unescaped ``|``, and is one line."""
    return (
        text == text.strip()
        and "\r" not in text
        and "\n" not in text
        and _UNESCAPED_PIPE.search(text) is None
    )


def text_mismatch(label: str, span: Span, expected: str, actual: str) -> CellMismatch:
    """A cell compared as text: the text is the value."""
    return CellMismatch(
        label=label,
        span=span,
        expected=Side(value=expected, text=expected),
        actual=Side(value=actual, text=actual),
        replacement=actual if fits_table_cell(actual) else None,
    )


def cell_extras(c: CellMismatch) -> dict[str, Any]:
    """A mismatched cell's wire extras, shared by the run result and the
    conformance trace (ADR 0023): the media type when the actual side is a
    file — ``actual`` is then its path — and how the two sides differ.
    """
    out: dict[str, Any] = {}
    if c.replacement is not None:
        out["replacement"] = c.replacement
    if isinstance(c.actual.value, FileContent):
        out["mediaType"] = c.actual.value.media_type
    if c.difference is not None:
        difference: dict[str, Any] = {"summary": c.difference.summary}
        if c.difference.file is not None:
            difference["path"] = c.difference.file.path
            difference["mediaType"] = c.difference.file.media_type
        out["difference"] = difference
    return out


def render_cell_value(value: Any) -> str:
    """Display rules 2-4 of the mismatch-rendering chain.

    Rule 1, the parameter type's ``format``, applies only on the
    inline-parameter path — see param_diff.py. A string renders as-is, any
    other primitive via ``str``, anything else via ``repr``. The ``repr``
    fallback is port-native and deliberately outside conformance — bundles
    that pin an object actual must use ``format``.
    """
    if isinstance(value, str):
        return value
    if value is None or isinstance(value, (bool, int, float)):
        return str(value)
    return repr(value)


def compare_row(
    returned: Any,
    checks: Sequence[RowCheck],
) -> tuple[CellMismatch, ...]:
    """Compare a row step's returned dict against the row's cells, answering
    the cells that differ.

    Only columns present on *returned* are checked; the rest are inputs.
    A non-dict return (including None) checks nothing. A key that is no column,
    or a dict with no column at all, raises ``ReturnShapeError``.
    """
    if returned is None or not isinstance(returned, dict):
        return ()
    _check_record_columns(returned, [c.column for c in checks], "")
    diffs: list[CellMismatch] = []
    for check in checks:
        if check.column not in returned:
            continue
        actual = render_cell_value(returned[check.column])
        if actual != check.value:
            diffs.append(text_mismatch(check.column, check.span, check.value, actual))
    return tuple(diffs)


def _check_record_columns(
    record: dict[Any, Any],
    columns: Sequence[str],
    where: str,
) -> None:
    """A returned record checks only the columns it has (#114), so its keys must
    be columns of the table — a misspelt key would otherwise check nothing — and
    it must have at least one, or it checks nothing at all.
    """
    unknown = next((key for key in record if key not in columns), None)
    if unknown is not None:
        raise ReturnShapeError(f'{where}unknown column "{unknown}"')
    if not any(column in record for column in columns):
        raise ReturnShapeError(f"{where}returned no column of the table")


class CellMismatchError(Exception):
    """Raised when one or more compared CELLS differ — an inline capture, a table
    cell, or a header-bound row's cell.

    Carries the mismatched cells so adapters can render/record them.
    """

    cells: tuple[CellMismatch, ...]

    def __init__(self, cells: Sequence[CellMismatch]) -> None:
        self.cells = tuple(cells)
        msg = "; ".join(
            f"{c.label}: expected {c.expected.text} but was {c.actual.text}"
            + (f" ({c.difference.summary})" if c.difference is not None else "")
            for c in self.cells
        )
        super().__init__(msg)


def is_cell_mismatch_error(e: object) -> bool:
    return isinstance(e, CellMismatchError)


class ReturnShapeError(Exception):
    """The step returned the wrong type or shape — an author mistake, not a value diff."""

    def __init__(self, message: str) -> None:
        super().__init__(message)


def compare_table(
    returned: Any,
    input_table: Table,
) -> tuple[CellMismatch, ...]:
    """Compare a whole-table step's returned table against the input table
    (the header row is labels, never compared).

    *returned* may be:
    - None           → no checks (returns empty tuple)
    - list[list]     → positional (array-of-arrays); reproduces every column
    - list[dict]     → keyed by header cell (array-of-records); checks only the
                       columns each record has, so a table can carry columns for
                       people alone (a "why") that no step echoes back (#114)

    Cells compare as exact strings (``str(value) == cell_text``).
    Type/shape problems raise ``ReturnShapeError``, including a record key that
    is no column (a typo would otherwise check nothing) and a record with no
    column at all.
    """
    if returned is None:
        return ()
    if not isinstance(returned, list):
        raise ReturnShapeError(
            f"expected a table (array of rows), got {type(returned).__name__}"
        )

    columns = input_table.header.cells  # type: ignore[union-attr]
    data_rows = input_table.rows

    if len(returned) != len(data_rows):
        raise ReturnShapeError(
            f"expected {len(data_rows)} row(s), got {len(returned)}"
        )

    def _is_record(r: Any) -> bool:
        return isinstance(r, dict)

    all_arrays = all(isinstance(r, list) for r in returned)
    all_records = all(_is_record(r) for r in returned)

    if not all_arrays and not all_records:
        raise ReturnShapeError("table rows must be all arrays or all objects")

    diffs: list[CellMismatch] = []
    for i, row in enumerate(data_rows):
        ret = returned[i]
        if all_records:
            _check_record_columns(ret, columns, f"row {i}: ")
        if all_arrays:
            cells_ret: list[Any] = ret
            if len(cells_ret) != len(columns):
                raise ReturnShapeError(
                    f"row {i}: expected {len(columns)} column(s), got {len(cells_ret)}"
                )
        for j, column in enumerate(columns):
            if all_arrays:
                actual_value = ret[j]
            else:
                rec: dict[str, Any] = ret
                if column not in rec:
                    continue
                actual_value = rec[column]

            expected = row.cells[j] if j < len(row.cells) else ""
            actual = render_cell_value(actual_value)
            span: Span = row.cell_spans[j] if j < len(row.cell_spans) else row.span  # type: ignore[assignment]
            if actual != expected:
                diffs.append(text_mismatch(column, span, expected, actual))
    return tuple(diffs)
