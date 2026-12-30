"""Tests for render_failure — pure human-readable rendering of diff errors."""
from varar_core.cell_diff import CellMismatchError, ReturnShapeError, text_mismatch
from varar_core.doc_string_diff import compare_doc_string
from varar_core.span import Span

from varar_runner.render import render_failure


def _span(line: int) -> Span:
    """Minimal Span anchored to a known line (offsets are arbitrary for rendering)."""
    return Span(
        start_offset=0,
        end_offset=1,
        start_line=line,
        start_col=1,
        end_line=line,
        end_col=2,
    )


# ---------------------------------------------------------------------------
# CellMismatchError
# ---------------------------------------------------------------------------


def test_cell_mismatch_lists_failing_cells():
    cells = (
        text_mismatch("total", _span(7), "9", "8"),
    )
    error = CellMismatchError(cells)
    result = render_failure(error, "", "oath.md")

    assert "total" in result
    assert "9" in result       # expected
    assert "8" in result       # actual
    assert "7" in result       # line number
    assert "oath.md" in result


def test_cell_mismatch_multiple_failing():
    cells = (
        text_mismatch("a", _span(10), "1", "2"),
        text_mismatch("b", _span(11), "3", "4"),
    )
    error = CellMismatchError(cells)
    result = render_failure(error, "", "my.md")

    assert "a" in result
    assert "b" in result
    assert "10" in result
    assert "11" in result


# ---------------------------------------------------------------------------
# A doc-string cell
# ---------------------------------------------------------------------------


def test_doc_string_cell_shows_expected_actual_and_line():
    diff = compare_doc_string("world\n", "hello\n", _span(15))
    assert diff is not None
    result = render_failure(CellMismatchError([diff]), "", "doc.md")

    assert "hello" in result
    assert "world" in result
    assert "15" in result


# ---------------------------------------------------------------------------
# ReturnShapeError
# ---------------------------------------------------------------------------


def test_return_shape_error_renders_message():
    error = ReturnShapeError("expected a table, got str")
    result = render_failure(error, "", "oath.md")

    assert "expected a table, got str" in result


# ---------------------------------------------------------------------------
# Generic exception
# ---------------------------------------------------------------------------


def test_generic_exception_renders_type_and_message():
    error = ValueError("boom")
    result = render_failure(error, "", "oath.md")

    assert result == "ValueError: boom"
