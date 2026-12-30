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


def test_a_formatted_actual_is_the_replacement_and_a_fallback_has_none() -> None:
    # ADR 0024.
    spans = [_span(14, 15)]
    assert compare_params([4], [3], spans, ["3"], [str])[0].replacement == "4"
    assert compare_params([4], [3], spans, ["3"])[0].replacement is None


def test_the_built_in_types_have_a_format() -> None:
    from varar_core.registry import create_registry, format_string

    formats = create_registry().formats
    assert formats["int"](6) == "6"
    assert formats["float"](2.5) == "2.5"
    assert formats["word"]("w") == "w"
    assert formats["string"] is format_string
    assert format_string("Dune's end") == '"Dune\'s end"'
    assert format_string('the "other"') == "'the \"other\"'"
    assert format_string('"Fear" isn\'t') == '"\\"Fear\\" isn\'t"'
