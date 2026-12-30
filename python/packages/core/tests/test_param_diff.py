"""test_param_diff.py — port of typescript/packages/core/tests/param-diff.test.ts"""
from __future__ import annotations

from varar_core.param_diff import compare_params
from varar_core.span import span_from_offsets

_SOURCE = "I should have 3 cukes in my big belly"


def _span(s: int, e: int):  # type: ignore[no-untyped-def]
    return span_from_offsets(_SOURCE, s, e)


def test_all_elements_equal_every_cell_ok() -> None:
    diffs = compare_params(
        [3, "big"],
        [3, "big"],
        [_span(14, 15), _span(31, 34)],
        ["3", "big"],
    )
    assert diffs == ()


def test_one_mismatching_element_cell_not_ok_with_expected_actual() -> None:
    diffs = compare_params(
        [4, "big"],
        [3, "big"],
        [_span(14, 15), _span(31, 34)],
        ["3", "big"],
    )
    # Only the cell that differs is answered.
    assert [d.label for d in diffs] == ["cell 1"]
    assert (diffs[0].expected.text, diffs[0].actual.text) == ("3", "4")
    assert (diffs[0].expected.value, diffs[0].actual.value) == (3, 4)
    # No parameter format: the actual text is a rendering of last resort.
    assert diffs[0].actual.fallback is True
    assert diffs[0].expected.fallback is False


def test_object_actuals_compare_structurally_across_references() -> None:
    diffs = compare_params(
        [{"iso": "NO"}],
        [{"iso": "NO"}],
        [_span(0, 2)],
        ["NO"],
    )
    assert diffs == ()
