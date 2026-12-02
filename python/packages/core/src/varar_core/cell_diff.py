"""cell_diff.py — port of typescript/packages/core/src/cell-diff.ts.

Pure functions and immutable types for comparing row/table step returns against
the authored Markdown cells.
"""
from __future__ import annotations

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
class CellDiff:
    """The verdict for one comparison of one CELL — the atomic value a sensor
    checks against the document. A cell is a table cell, a header-bound row's
    cell, or a value captured from a paragraph by an expression parameter; all
    three land here. ``column`` labels the cell (a header cell's text, or
    ``arg N`` for an inline capture).
    """

    column: str
    span: Span
    expected: str
    actual: str
    ok: bool
    # The raw pre-display values, present on the inline-parameter path (where
    # comparison is deep equality over transformed values). Adapter-facing;
    # never serialized into run results or conformance artifacts.
    expected_value: Any = None
    actual_value: Any = None
    # True when the parameter type's ``format`` rendered ``actual`` — the
    # display pair is document notation, and adapters should prefer it over
    # the raw values in their expected/actual projection.
    formatted: bool = False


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
) -> tuple[CellDiff, ...]:
    """Compare a row step's returned dict against the row's cells.

    Only columns present on *returned* are checked; the rest are inputs.
    A non-dict return (including None) checks nothing. A key that is no column,
    or a dict with no column at all, raises ``ReturnShapeError``.
    """
    if returned is None or not isinstance(returned, dict):
        return ()
    _check_record_columns(returned, [c.column for c in checks], "")
    diffs: list[CellDiff] = []
    for check in checks:
        if check.column not in returned:
            continue
        actual = render_cell_value(returned[check.column])
        diffs.append(
            CellDiff(
                column=check.column,
                span=check.span,
                expected=check.value,
                actual=actual,
                ok=actual == check.value,
            )
        )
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

    cells: tuple[CellDiff, ...]

    def __init__(self, cells: Sequence[CellDiff]) -> None:
        self.cells = tuple(cells)
        msg = "; ".join(
            f"{c.column}: expected {c.expected} but was {c.actual}" for c in self.cells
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
) -> tuple[CellDiff, ...]:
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

    diffs: list[CellDiff] = []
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
            diffs.append(
                CellDiff(
                    column=column,
                    span=span,
                    expected=expected,
                    actual=actual,
                    ok=actual == expected,
                )
            )
    return tuple(diffs)
