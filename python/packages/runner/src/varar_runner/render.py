"""render.py — pure human-readable rendering of var diff errors.

Pure function: no I/O, no side effects.
"""
from __future__ import annotations

from varar_core.cell_diff import ReturnShapeError, is_cell_mismatch_error
from varar_core.release import is_release_error, read_release_failures


def render_failure(error: BaseException, source: str, path: str) -> str:  # noqa: ARG001
    """Render a step failure as a human-readable, markdown-anchored string.

    Dispatches on the concrete error type:
    - CellMismatchError   → list each failing cell with column/expected/actual/line.
    - ReturnShapeError    → its message.
    - Any other exception → ``TypeName: message``.

    An example whose state's release failed too (ADR 0021) — the group
    ``with_release_failures`` makes, or the failure itself carrying them —
    renders its own failure first, then every release error. A passed example
    whose release failed renders the ``ReleaseError``'s summary.

    ``source`` is available for additional context but line numbers from spans
    are the primary anchor.
    """
    if is_release_error(error):
        return f"ReleaseError: {error.message}"  # type: ignore[attr-defined]
    if isinstance(error, BaseExceptionGroup) and error.exceptions:
        first = error.exceptions[0]
        if read_release_failures(first):
            error = first
    released = read_release_failures(error)
    if released:
        listed = "\n".join(f"  - {type(r).__name__}: {r}" for r in released)
        return (
            f"{_render_one(error, path)}\n\n"
            f"Releasing the example's state also failed:\n{listed}"
        )
    return _render_one(error, path)


def _render_one(error: BaseException, path: str) -> str:
    if is_cell_mismatch_error(error):
        lines: list[str] = [f"Cell mismatch in {path}:"]
        for cell in error.cells:  # type: ignore[union-attr]
            difference = "" if cell.difference is None else f" ({cell.difference.summary})"
            lines.append(
                f"  line {cell.span.start_line} | {cell.label}"
                f" — expected: {cell.expected.text!r}, actual: {cell.actual.text!r}{difference}"
            )
        return "\n".join(lines)

    if isinstance(error, ReturnShapeError):
        return str(error)

    return f"{type(error).__name__}: {error}"
