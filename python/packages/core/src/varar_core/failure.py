"""failure.py — port of typescript/packages/core/src/failure.ts.

Converts a thrown step error into the structured ExampleFailure payload.
Shared by every producer so failures are byte-identical.
"""
from __future__ import annotations

import re
from typing import Any

from varar_core.cell_diff import CellMismatch, FileContent, is_cell_mismatch_error
from varar_core.failure_anchor import read_failure_anchor, read_failure_doc_path
from varar_core.release import is_release_error, read_release_failures
from varar_core.result import AnchorRange, CellDifference, CellFailure, ExampleFailure


def _failing_line(stack: str, oath_path: str) -> int | None:
    """Recover the 1-based failing line from a ``<oathPath>:line:col`` frame."""
    escaped = re.escape(oath_path)
    m = re.search(rf"{escaped}:(\d+):\d+", stack)
    return int(m.group(1)) if m else None


def to_failure(
    error: Any,
    oath_path: str,
    fallback_line: int,
) -> ExampleFailure:
    """Convert a thrown step error to an ExampleFailure.

    Checks for ``CellMismatchError`` first to
    populate structured ``cells``/``doc`` payloads; falls back to a plain
    message + stack for any other exception.

    ``error.stack`` (if present as a string attribute) is used verbatim — this
    matches the TypeScript port where execute.ts injects a ``<oathPath>:line:col``
    frame that ``_failing_line`` then extracts.
    """
    # Prefer a manually-set .stack attribute (mirrors TS Error.stack behaviour).
    raw_stack = getattr(error, "stack", None)
    stack: str = raw_stack if isinstance(raw_stack, str) else str(error)
    message: str = str(error)

    cells: tuple[CellFailure, ...] | None = None
    if is_cell_mismatch_error(error):
        failing = tuple(_cell_failure(c) for c in error.cells)
        if failing:
            cells = failing

    # The failing step may have been spliced in from another oath (ADR 0016).
    # Its line lives in THAT document's stack frame, and every offset in this
    # payload is relative to it.
    doc_path = read_failure_doc_path(error)
    line = _failing_line(stack, doc_path or oath_path) if stack else None

    # execute_plan attached the anchor when it caught the error, so this is the
    # failing step's span (or the first mismatched cell's). Absent only when the
    # error never passed through a step — then ``line`` is all a renderer gets.
    anchor = read_failure_anchor(error)

    return ExampleFailure(
        line=line if line is not None else fallback_line,
        message=message,
        stack=stack,
        cells=cells,
        anchor=(
            None
            if anchor is None
            else AnchorRange(from_=anchor.start_offset, to=anchor.end_offset)
        ),
        doc_path=doc_path,
    )


def to_example_failures(
    error: Any,
    oath_path: str,
    first_line: int,
) -> tuple[ExampleFailure | None, tuple[ExampleFailure, ...]]:
    """What an example that raised reports in its run result: ``failure`` for
    what failed in its steps, ``release_failures`` for what failed while
    releasing its state (ADR 0021).

    An example whose steps passed and whose release raised has only release
    failures. A release error has no step, so its ``line`` is the example's
    first line.
    """
    released = tuple(_release_failure(e, first_line) for e in read_release_failures(error))
    failure = None if is_release_error(error) else to_failure(error, oath_path, first_line)
    return failure, released


def _release_failure(error: Any, line: int) -> ExampleFailure:
    raw_stack = getattr(error, "stack", None)
    return ExampleFailure(
        line=line,
        message=str(error),
        stack=raw_stack if isinstance(raw_stack, str) else str(error),
    )


def _cell_failure(c: CellMismatch) -> CellFailure:
    file = c.actual.value if isinstance(c.actual.value, FileContent) else None
    return CellFailure(
        from_=c.span.start_offset,
        to=c.span.end_offset,
        actual=c.actual.text,
        replacement=c.replacement,
        media_type=None if file is None else file.media_type,
        difference=(
            None
            if c.difference is None
            else CellDifference(
                summary=c.difference.summary,
                path=None if c.difference.file is None else c.difference.file.path,
                media_type=None if c.difference.file is None else c.difference.file.media_type,
            )
        ),
    )


def produced_files(error: Any) -> tuple[FileContent, ...]:
    """The files a failure produced (ADR 0023): each mismatched image's actual
    side, and the picture of its difference when there is one. The shell writes
    them, relative to the project."""
    if not is_cell_mismatch_error(error):
        return ()
    files: list[FileContent] = []
    for c in error.cells:
        if isinstance(c.actual.value, FileContent):
            files.append(c.actual.value)
        if c.difference is not None and c.difference.file is not None:
            files.append(c.difference.file)
    return tuple(files)
