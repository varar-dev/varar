"""test_plan.py — port of typescript/packages/core/tests/plan.test.ts."""
from __future__ import annotations

from varar_core.parse import parse
from varar_core.plan import plan
from varar_core.registry import add_step, create_registry
from varar_core.reference import build_workspace, empty_workspace


# For a test about something else, whose example has no sensor.
_NO_SENSOR_CHECK = {"example-without-sensor": "off"}


def _noop(*_args: object, **_kwargs: object) -> None:
    pass


def _reg():
    r = create_registry()
    r = add_step(r, expression="I have {int} in my account", expression_source_file="steps.ts", expression_source_line=1, handler=_noop, kind="stimulus")
    r = add_step(r, expression="I withdraw {int}", expression_source_file="steps.ts", expression_source_line=2, handler=_noop, kind="stimulus")
    r = add_step(r, expression="I should have {int} left", expression_source_file="steps.ts", expression_source_line=3, handler=_noop, kind="stimulus")
    return r


def test_plan_produces_a_planned_example_with_steps_in_document_order() -> None:
    source = "# Withdrawing\n\nGiven I have 100 in my account. When I withdraw 40. Then I should have 60 left."
    doc = parse("w.md", source)
    result = plan(doc, _reg(), empty_workspace(), _NO_SENSOR_CHECK)
    assert result.diagnostics == ()
    assert len(result.examples) == 1
    ex = result.examples[0]
    # The whole paragraph is the key; its only heading names it (ADR 0017).
    assert ex.key == "Given I have 100 in my account. When I withdraw 40. Then I should have 60 left"
    assert ex.name == "Withdrawing"
    assert ex.scope_stack == ("Withdrawing",)
    assert [s.text for s in ex.steps] == [
        "I have 100 in my account",
        "I withdraw 40",
        "I should have 60 left",
    ]
    assert ex.steps[0].args == (100,)


def test_the_example_key_is_the_entire_paragraph_even_when_only_part_of_it_matches() -> None:
    source = "It was a dark night. I withdraw 40. Nobody was watching."
    result = plan(parse("w.md", source), _reg(), empty_workspace())
    assert len(result.examples) == 1
    assert result.examples[0].key == "It was a dark night. I withdraw 40. Nobody was watching"
    # With no heading, the name is the key's first sentence.
    assert result.examples[0].name == "It was a dark night"
    assert [s.text for s in result.examples[0].steps] == ["I withdraw 40"]


def test_hard_line_breaks_inside_the_paragraph_collapse_to_single_spaces_in_the_key() -> None:
    result = plan(parse("w.md", "I withdraw 40.\nI should have 60 left."), _reg(), empty_workspace())
    assert result.examples[0].key == "I withdraw 40. I should have 60 left"


# ---- Names (ADR 0017) -------------------------------------------------------


def _names(source: str) -> list[str]:
    return [ex.name for ex in plan(parse("w.md", source), _reg(), empty_workspace()).examples]


def test_an_example_alone_under_its_heading_is_named_by_the_heading() -> None:
    assert _names("# Bank\n\n## Withdrawing\n\nI withdraw 40.") == ["Withdrawing"]


def test_examples_sharing_a_heading_are_named_heading_and_first_sentence() -> None:
    assert _names(
        "## Withdrawing\n\nI withdraw 40. I should have 60 left.\n\n---\n\nI withdraw 10."
    ) == ["Withdrawing › I withdraw 40", "Withdrawing › I withdraw 10"]


def test_names_that_are_still_equal_are_numbered_in_document_order() -> None:
    assert _names(
        "## Twice\n\nI withdraw 40.\n\n---\n\nI withdraw 40.\n\n---\n\nI withdraw 40."
    ) == [
        "Twice › I withdraw 40",
        "Twice › I withdraw 40 (2)",
        "Twice › I withdraw 40 (3)",
    ]
    assert _names("I withdraw 40.\n\n---\n\nI withdraw 40.") == [
        "I withdraw 40",
        "I withdraw 40 (2)",
    ]


def test_the_same_heading_text_under_different_parents_shares_no_group() -> None:
    # `Withdrawing` appears twice, under different parents: each is alone under
    # its own chain, so each is named by the heading, then numbered.
    assert _names(
        "# Cash\n\n## Withdrawing\n\nI withdraw 40.\n\n# Card\n\n## Withdrawing\n\nI withdraw 10."
    ) == ["Withdrawing", "Withdrawing (2)"]


def test_plan_emits_ambiguous_match_diagnostic_and_produces_no_example() -> None:
    r = create_registry()
    r = add_step(r, expression="I have {int} cukes", expression_source_file="a.ts", expression_source_line=3, handler=_noop, kind="stimulus")
    r = add_step(r, expression="I have {int} {word}", expression_source_file="a.ts", expression_source_line=8, handler=_noop, kind="stimulus")
    doc = parse("e.md", "# Ambig\n\nGiven I have 5 cukes")
    result = plan(doc, r, empty_workspace())
    assert len(result.diagnostics) == 1
    assert result.diagnostics[0].code == "ambiguous-match"
    # An ambiguous candidate has no runnable step, so it is prose (a delimiter),
    # not an example — the diagnostic is the signal. See ADR 0012.
    assert result.examples == ()


def test_plan_skips_example_with_no_matches() -> None:
    source = "# Just docs\n\nSome prose with no matches and no keywords."
    doc = parse("d.md", source)
    result = plan(doc, _reg(), empty_workspace())
    assert result.examples == ()
    # Nothing about the sentence — only that the oath as a whole runs nothing.
    assert [d.code for d in result.diagnostics] == ["oath-without-examples"]


def test_plan_merges_consecutive_list_items_into_one_example() -> None:
    r = create_registry()
    r = add_step(r, expression="I have {int} in my account", expression_source_file="s.ts", expression_source_line=1, handler=_noop, kind="stimulus")
    r = add_step(r, expression="I withdraw {int}", expression_source_file="s.ts", expression_source_line=2, handler=_noop, kind="stimulus")
    # Two list items, no delimiter between them → one example, shared state (ADR
    # 0012). A bulleted scenario reads as Given/When/Then bullets.
    source = "# Bullets\n\n- Given I have 100 in my account\n- When I withdraw 40"
    result = plan(parse("b.md", source), r, empty_workspace())
    assert len(result.examples) == 1
    assert [s.text for s in result.examples[0].steps] == [
        "I have 100 in my account",
        "I withdraw 40",
    ]


def test_plan_walks_blockquote_content_as_step_bearing() -> None:
    r = create_registry()
    r = add_step(r, expression="I have {int} in my account", expression_source_file="s.ts", expression_source_line=1, handler=_noop, kind="stimulus")
    source = "# Quote\n\n> Given I have 100 in my account"
    result = plan(parse("q.md", source), r, empty_workspace())
    assert len(result.examples[0].steps) == 1


def test_markdown_table_immediately_after_step_attaches_as_data_table() -> None:
    r = create_registry()
    r = add_step(r, expression="these users exist", expression_source_file="s.ts", expression_source_line=1, handler=_noop, kind="stimulus")
    source = "# Users\nGiven these users exist:\n\n| name | age |\n|------|-----|\n| Bob  | 30  |\n| Eve  | 25  |"
    result = plan(parse("u.md", source), r, empty_workspace())
    step = result.examples[0].steps[0]
    assert step.data_table is not None
    assert step.data_table.header.cells == ("name", "age")
    assert len(step.data_table.rows) == 2


def test_table_not_immediately_after_step_does_not_attach() -> None:
    r = create_registry()
    r = add_step(r, expression="these users exist", expression_source_file="s.ts", expression_source_line=1, handler=_noop, kind="stimulus")
    source = "# Mid\nGiven these users exist:\n\nSome interrupting prose.\n\n| name | age |\n|------|-----|\n| Bob  | 30  |"
    result = plan(parse("m.md", source), r, empty_workspace())
    step = result.examples[0].steps[0]
    assert step.data_table is None


def test_fenced_code_block_immediately_after_step_attaches_as_doc_string() -> None:
    r = create_registry()
    r = add_step(r, expression="I send the payload", expression_source_file="s.ts", expression_source_line=1, handler=_noop, kind="stimulus")
    source = "# Payload\nWhen I send the payload:\n\n```json\n{ \"action\": \"import\" }\n```"
    result = plan(parse("p.md", source), r, empty_workspace())
    step = result.examples[0].steps[0]
    assert step.doc_string is not None
    assert step.doc_string.content_type == "json"
    assert step.doc_string.content == '{ "action": "import" }\n'


def test_step_with_no_following_fence_has_no_doc_string() -> None:
    r = create_registry()
    r = add_step(r, expression="I send the payload", expression_source_file="s.ts", expression_source_line=1, handler=_noop, kind="stimulus")
    result = plan(parse("p.md", "# P\nWhen I send the payload"), r, empty_workspace())
    assert result.examples[0].steps[0].doc_string is None


def test_keyword_led_sentence_with_no_match_produces_no_diagnostic() -> None:
    r = create_registry()
    doc = parse("m.md", "# Empty\n\nGiven I have 5 cukes in my belly.")
    result = plan(doc, r, empty_workspace())
    assert [d.code for d in result.diagnostics] == ["oath-without-examples"]


def test_unmatched_sentence_without_keyword_is_silently_prose() -> None:
    r = create_registry()
    doc = parse("p.md", "# Prose\n\nI have 5 cukes in my belly.")
    result = plan(doc, r, empty_workspace())
    assert [d.code for d in result.diagnostics] == ["oath-without-examples"]


def test_header_bound_table_expands_into_one_example_per_row() -> None:
    r = create_registry()
    r = add_step(r, expression="each row lists the dice, the category and the score", expression_source_file="s.ts", expression_source_line=1, handler=_noop, kind="stimulus")
    source = (
        "# Yahtzee\n\n"
        "each row lists the dice, the category and the score:\n\n"
        "| dice          | category   | score |\n"
        "| ------------- | ---------- | ----- |\n"
        "| 3, 3, 3, 4, 4 | full house | 17    |\n"
        "| 3, 3, 3, 3, 3 | Yahtzee    | 50    |"
    )
    result = plan(parse("y.md", source), r, empty_workspace(), _NO_SENSOR_CHECK)
    assert result.diagnostics == ()
    assert len(result.examples) == 2
    first, second = result.examples
    assert len(first.steps) == 1
    assert first.steps[0].args == ({"dice": "3, 3, 3, 4, 4", "category": "full house", "score": "17"},)
    assert second.steps[0].args == ({"dice": "3, 3, 3, 3, 3", "category": "Yahtzee", "score": "50"},)
    # The table is NOT attached as a data_table on the step.
    assert first.steps[0].data_table is None


def test_table_whose_paragraph_names_only_some_header_cells_keeps_whole_table_behaviour() -> None:
    r = create_registry()
    r = add_step(r, expression="these users exist", expression_source_file="s.ts", expression_source_line=1, handler=_noop, kind="stimulus")
    # "these users exist" names neither `name` nor `age` — no row mode.
    source = (
        "# Users\nthese users exist:\n\n"
        "| name | age |\n| ---- | --- |\n| Bob  | 30  |\n| Eve  | 25  |"
    )
    result = plan(parse("u.md", source), r, empty_workspace())
    assert len(result.examples) == 1
    step = result.examples[0].steps[0]
    assert step.data_table is not None
    assert step.data_table.header.cells == ("name", "age")
    assert len(step.data_table.rows) == 2


def test_header_bound_matching_is_case_sensitive() -> None:
    r = create_registry()
    r = add_step(r, expression="each row lists the Dice and the Score", expression_source_file="s.ts", expression_source_line=1, handler=_noop, kind="stimulus")
    # Headers are lower-case `dice`/`score`; the prose says `Dice`/`Score`.
    source = (
        "# Case\neach row lists the Dice and the Score:\n\n"
        "| dice      | score |\n| --------- | ----- |\n| 1,1,1,1,1 | 5     |"
    )
    result = plan(parse("c.md", source), r, empty_workspace())
    # No exact-case match → falls back to a single whole-table example.
    assert len(result.examples) == 1
    assert result.examples[0].steps[0].data_table is not None
    assert len(result.examples[0].steps[0].data_table.rows) == 1


def test_header_bound_rows_are_named_by_cells_and_nested_under_paragraph() -> None:
    r = create_registry()
    r = add_step(r, expression="each row lists the dice, the category and the score", expression_source_file="s.ts", expression_source_line=1, handler=_noop, kind="stimulus")
    source = (
        "# Yahtzee\n\n"
        "each row lists the dice, the category and the score:\n\n"
        "| dice          | category   | score |\n"
        "| ------------- | ---------- | ----- |\n"
        "| 3, 3, 3, 4, 4 | full house | 17    |\n"
        "| 3, 3, 3, 3, 3 | Yahtzee    | 50    |"
    )
    result = plan(parse("y.md", source), r, empty_workspace())
    assert [e.name for e in result.examples] == [
        "3, 3, 3, 4, 4 / full house / 17",
        "3, 3, 3, 3, 3 / Yahtzee / 50",
    ]
    for ex in result.examples:
        assert ex.scope_stack == ("Yahtzee", "each row lists the dice, the category and the score")
    lines = [e.span.start_line for e in result.examples]
    assert len(set(lines)) == 2
    assert lines[0] < lines[1]


def test_detached_table_produces_no_diagnostic() -> None:
    r = create_registry()
    r = add_step(r, expression="I have {int} cukes", expression_source_file="s.ts", expression_source_line=1, handler=_noop, kind="stimulus")
    source = (
        "# Detached\n\n"
        "Given I have 5 cukes.\n\n"
        "Some interrupting prose paragraph.\n\n"
        "| name | age |\n|------|-----|\n| Bob  | 30  |"
    )
    result = plan(parse("o.md", source), r, empty_workspace(), _NO_SENSOR_CHECK)
    assert result.diagnostics == ()


def test_header_bound_row_example_carries_row_checks() -> None:
    r = create_registry()
    r = add_step(r, expression="each row lists the dice, the category and the score", expression_source_file="s.ts", expression_source_line=1, handler=_noop, kind="stimulus")
    source = (
        "# Yahtzee\n\n"
        "each row lists the dice, the category and the score:\n\n"
        "| dice          | category   | score |\n"
        "| ------------- | ---------- | ----- |\n"
        "| 3, 3, 3, 4, 4 | full house | 17    |"
    )
    result = plan(parse("y.md", source), r, empty_workspace())
    checks = result.examples[0].row_checks
    assert checks is not None
    assert [c.column for c in checks] == ["dice", "category", "score"]
    assert [c.value for c in checks] == ["3, 3, 3, 4, 4", "full house", "17"]
    # The score cell span slices back to "17" in the source.
    score_check = checks[2]
    assert source[score_check.span.start_offset:score_check.span.end_offset] == "17"


def test_error_fence_marks_expected_outcome_fail_with_message() -> None:
    r = add_step(create_registry(), expression="I divide {int} by {int}", expression_source_file="s.ts", expression_source_line=1, handler=_noop, kind="stimulus")
    src = "# Division\n\nI divide 1 by 0.\n\n```error\ndivision by zero\n```\n"
    ex = plan(parse("e.md", src), r, empty_workspace()).examples[0]
    assert ex.expected_outcome == "fail"
    assert ex.expected_error_message == "division by zero"
    # The error fence must NOT become a docString attachment on the step.
    assert ex.steps[0].doc_string is None


def test_no_error_fence_leaves_expected_outcome_undefined() -> None:
    r = add_step(create_registry(), expression="I divide {int} by {int}", expression_source_file="s.ts", expression_source_line=1, handler=_noop, kind="stimulus")
    ex = plan(parse("e.md", "# Division\n\nI divide 1 by 1."), r, empty_workspace()).examples[0]
    assert ex.expected_outcome is None


def test_error_fence_with_no_matching_step_emits_error_fence_without_step() -> None:
    r = add_step(create_registry(), expression="I divide {int} by {int}", expression_source_file="s.ts", expression_source_line=1, handler=_noop, kind="stimulus")
    src = "# Nope\n\nThis prose matches nothing.\n\n```error\nboom\n```\n"
    result = plan(parse("e.md", src), r, empty_workspace())
    assert result.examples == ()
    assert len(result.diagnostics) == 1
    assert result.diagnostics[0].code == "error-fence-without-step"


def test_error_fence_on_ambiguous_example_emits_both_diagnostics() -> None:
    r = create_registry()
    r = add_step(r, expression="I divide {int} by {int}", expression_source_file="s.ts", expression_source_line=1, handler=_noop, kind="stimulus")
    r = add_step(r, expression="I divide 1 by 0", expression_source_file="s.ts", expression_source_line=2, handler=_noop, kind="stimulus")
    src = "# Ambiguous\n\nI divide 1 by 0.\n\n```error\nboom\n```\n"
    result = plan(parse("e.md", src), r, empty_workspace())
    codes = sorted(d.code for d in result.diagnostics)
    assert codes == ["ambiguous-match", "error-fence-without-step"]


def test_header_binding_param_spans_point_at_header_cells_in_paragraph() -> None:
    """HeaderBinding.param_spans must be the header-cell word spans, not the step's regex captures."""
    r = create_registry()
    r = add_step(
        r,
        expression="each row lists the dice, the category and the score",
        expression_source_file="s.ts",
        expression_source_line=1,
        handler=_noop,
        kind="stimulus",
    )
    source = (
        "# Yahtzee\n\n"
        "each row lists the dice, the category and the score:\n\n"
        "| dice          | category   | score |\n"
        "| ------------- | ---------- | ----- |\n"
        "| 3, 3, 3, 4, 4 | full house | 17    |"
    )
    result = plan(parse("y.md", source), r, empty_workspace())
    assert len(result.examples) == 1
    ex = result.examples[0]
    assert ex.header_binding is not None
    hb = ex.header_binding
    # One span per header cell, not the step-expression regex captures (which are empty).
    assert len(hb.param_spans) == 3
    # Each span must slice back to the header-cell word in the source (ASCII so UTF-16 == CP).
    assert source[hb.param_spans[0].start_offset : hb.param_spans[0].end_offset] == "dice"
    assert source[hb.param_spans[1].start_offset : hb.param_spans[1].end_offset] == "category"
    assert source[hb.param_spans[2].start_offset : hb.param_spans[2].end_offset] == "score"


def test_doc_string_step_carries_fence_body_span() -> None:
    r = add_step(create_registry(), expression="the payload is", expression_source_file="s.ts", expression_source_line=1, handler=_noop, kind="stimulus")
    source = "# T\n\nthe payload is:\n\n```json\n{ \"ok\": true }\n```"
    result = plan(parse("d.md", source), r, empty_workspace())
    ds = result.examples[0].steps[0].doc_string
    assert ds is not None
    assert ds.content == '{ "ok": true }\n'
    # The span slices back to the exact body content (trailing newline included).
    assert source[ds.span.start_offset:ds.span.end_offset] == '{ "ok": true }\n'


# ---- Example boundaries (ADR 0012, ADR 0022) -------------------------------


def _step_texts(result) -> list[list[str]]:
    return [[s.text for s in e.steps] for e in result.examples]


def test_consecutive_matching_paragraphs_are_an_example_each() -> None:
    source = "I have 100 in my account.\n\nI withdraw 40.\n\nI should have 60 left."
    result = plan(parse("m.md", source), _reg(), empty_workspace())
    assert _step_texts(result) == [
        ["I have 100 in my account"],
        ["I withdraw 40"],
        ["I should have 60 left"],
    ]
    assert [e.name for e in result.examples] == [
        "I have 100 in my account",
        "I withdraw 40",
        "I should have 60 left",
    ]


def test_the_items_of_a_list_are_the_steps_of_one_example() -> None:
    source = "- I have 100 in my account.\n- I withdraw 40.\n- I should have 60 left."
    result = plan(parse("m.md", source), _reg(), empty_workspace())
    assert _step_texts(result) == [
        ["I have 100 in my account", "I withdraw 40", "I should have 60 left"]
    ]
    # The key is the first matching item's text; with no heading, the name is
    # its first sentence.
    assert result.examples[0].key == "I have 100 in my account"
    assert result.examples[0].name == "I have 100 in my account"


def test_a_list_after_a_paragraph_starts_a_new_example_and_so_does_a_paragraph_after_a_list() -> (
    None
):
    source = (
        "I have 100 in my account.\n\n- I withdraw 40.\n- I should have 60 left.\n\nI withdraw 40."
    )
    result = plan(parse("m.md", source), _reg(), empty_workspace())
    assert _step_texts(result) == [
        ["I have 100 in my account"],
        ["I withdraw 40", "I should have 60 left"],
        ["I withdraw 40"],
    ]


def test_a_matching_paragraph_after_a_table_or_a_doc_string_continues_the_example() -> None:
    table = "I have 100 in my account.\n\n| a |\n| - |\n| 1 |\n\nI withdraw 40."
    fence = "I have 100 in my account.\n\n```\ntext\n```\n\nI withdraw 40."
    for source in (table, fence):
        result = plan(parse("m.md", source), _reg(), empty_workspace())
        assert _step_texts(result) == [["I have 100 in my account", "I withdraw 40"]]


def test_only_the_paragraph_straight_after_a_table_continues_the_example() -> None:
    source = (
        "I have 100 in my account.\n\n| a |\n| - |\n| 1 |\n\n"
        "I withdraw 40.\n\nI should have 60 left."
    )
    result = plan(parse("m.md", source), _reg(), empty_workspace())
    assert _step_texts(result) == [
        ["I have 100 in my account", "I withdraw 40"],
        ["I should have 60 left"],
    ]


def test_thematic_break_between_matching_paragraphs_splits_them() -> None:
    source = "I have 100 in my account.\n\n---\n\nI withdraw 40."
    result = plan(parse("h.md", source), _reg(), empty_workspace())
    assert len(result.examples) == 2
    assert [[s.text for s in e.steps] for e in result.examples] == [
        ["I have 100 in my account"],
        ["I withdraw 40"],
    ]


def test_heading_between_matching_paragraphs_splits_them() -> None:
    source = "I have 100 in my account.\n\n## Next\n\nI withdraw 40."
    result = plan(parse("hd.md", source), _reg(), empty_workspace())
    assert len(result.examples) == 2
    assert result.examples[1].scope_stack == ("Next",)


def test_prose_paragraph_between_matching_paragraphs_splits_the_example() -> None:
    source = "I have 100 in my account.\n\nJust explaining what happens next.\n\nI withdraw 40."
    result = plan(parse("p.md", source), _reg(), empty_workspace())
    assert len(result.examples) == 2
    assert [[s.text for s in e.steps] for e in result.examples] == [
        ["I have 100 in my account"],
        ["I withdraw 40"],
    ]


def test_leading_and_trailing_prose_does_not_merge_into_an_example() -> None:
    source = "A preamble that matches nothing.\n\nI withdraw 40.\n\nA closing remark."
    result = plan(parse("pp.md", source), _reg(), empty_workspace())
    assert len(result.examples) == 1
    assert [s.text for s in result.examples[0].steps] == ["I withdraw 40"]


def test_multi_table_shape_two_tables_in_one_example_survive_blank_lines() -> None:
    r = create_registry()
    r = add_step(r, expression="the following users have been imported", expression_source_file="s.ts", expression_source_line=1, handler=_noop, kind="stimulus")
    r = add_step(r, expression="the following assets have been imported", expression_source_file="s.ts", expression_source_line=2, handler=_noop, kind="stimulus")
    source = (
        "Given the following users have been imported:\n\n"
        "| email | name |\n| ----- | ---- |\n| a@b.c | Ada  |\n\n"
        "And the following assets have been imported:\n\n"
        "| name  |\n| ----- |\n| Moose |"
    )
    result = plan(parse("basket.md", source), r, empty_workspace())
    assert len(result.examples) == 1
    ex = result.examples[0]
    assert len(ex.steps) == 2
    assert ex.steps[0].data_table is not None
    assert len(ex.steps[0].data_table.rows) == 1
    assert ex.steps[1].data_table is not None
    assert len(ex.steps[1].data_table.rows) == 1


# ---------------------------------------------------------------------------
# Reference blocks (ADR 0016): the example an opening reference starts belongs
# to the REFERRING document — its span and its headings — while the spliced
# steps keep their spans in the referenced one.
# ---------------------------------------------------------------------------

_SHARED = """# Shared world states

## Fees are enabled

Fees are enabled.

## A stocked library

I have 100 in my account.
"""


def _plan_with(main: str):
    from varar_core.reference import build_workspace

    r = _reg()
    r = add_step(r, expression="Fees are enabled", expression_source_file="steps.ts", expression_source_line=4, handler=_noop, kind="stimulus")
    main_doc = parse("fees.md", main)
    workspace = build_workspace([main_doc, parse("shared.md", _SHARED)])
    # These tests are about references; their examples need no sensor.
    return plan(main_doc, r, workspace, _NO_SENSOR_CHECK)


def test_an_example_a_reference_opens_is_placed_at_the_reference_block_under_the_referring_headings() -> None:
    main = "# Late fees\n\n[A stocked library](./shared.md#a-stocked-library)\n\nI withdraw 40.\n"
    planned = _plan_with(main)
    assert planned.diagnostics == ()
    ex = planned.examples[0]
    assert [s.text for s in ex.steps] == ["I have 100 in my account", "I withdraw 40"]
    assert ex.scope_stack == ("Late fees",)
    assert (ex.span.start_line, ex.span.start_col, ex.span.end_line) == (3, 1, 5)
    assert main[ex.span.start_offset : ex.span.end_offset] == (
        "[A stocked library](./shared.md#a-stocked-library)\n\nI withdraw 40."
    )


def test_an_example_that_is_nothing_but_a_reference_spans_the_reference_block_and_keeps_host_headings() -> None:
    main = "# Late fees\n\n## Invariants\n\n[Fees are enabled](./shared.md#fees-are-enabled)\n"
    planned = _plan_with(main)
    assert len(planned.examples) == 1
    ex = planned.examples[0]
    assert [s.text for s in ex.steps] == ["Fees are enabled"]
    assert ex.scope_stack == ("Late fees", "Invariants")
    assert main[ex.span.start_offset : ex.span.end_offset] == (
        "[Fees are enabled](./shared.md#fees-are-enabled)"
    )


def test_a_reference_mid_example_extends_the_example_to_the_reference_block_not_into_the_other_file() -> None:
    main = "# Late fees\n\nI withdraw 40.\n\n[Fees are enabled](./shared.md#fees-are-enabled)\n"
    planned = _plan_with(main)
    ex = planned.examples[0]
    assert [s.text for s in ex.steps] == ["I withdraw 40", "Fees are enabled"]
    assert main[ex.span.start_offset : ex.span.end_offset] == (
        "I withdraw 40.\n\n[Fees are enabled](./shared.md#fees-are-enabled)"
    )


def _library_registry():
    r = create_registry()
    for line, expression in enumerate(("I shelve {int} books", "I borrow a book"), start=1):
        r = add_step(
            r,
            expression=expression,
            expression_source_file="library.steps.py",
            expression_source_line=line,
            kind="stimulus",
            handler=lambda *_: None,
        )
    return r


def test_reference_whose_anchor_names_two_headings_is_ambiguous() -> None:
    shared = parse(
        "shared.md",
        "# Shared\n\n## A stocked library\n\nI shelve 3 books.\n\n## A stocked library\n\nI shelve 5 books.\n",
    )
    host = parse(
        "example.md",
        "# Late fees\n\n[A stocked library](./shared.md#a-stocked-library)\n\nI borrow a book.\n",
    )
    result = plan(host, _library_registry(), build_workspace((shared, host)))
    assert [d.code for d in result.diagnostics] == ["ambiguous-anchor"]
    d = result.diagnostics[0]
    assert d.severity == "error"
    assert d.span == host.examples[0].span
    assert d.message == (
        'Reference to "A stocked library" is ambiguous: "shared.md" has 2 headings '
        'with the anchor "#a-stocked-library" (lines 3, 7).\n'
        "Rename the headings so each has an anchor of its own."
    )
    # The reference contributes nothing; the host's own step still plans.
    assert [ex.key for ex in result.examples] == ["I borrow a book"]
    assert [ex.name for ex in result.examples] == ["Late fees"]


def test_whole_file_reference_is_never_ambiguous() -> None:
    shared = parse(
        "shared.md",
        "## A stocked library\n\nI shelve 3 books.\n\n## A stocked library\n\nI shelve 5 books.\n",
    )
    host = parse("example.md", "# Late fees\n\n[Setup](./shared.md)\n\nI borrow a book.\n")
    result = plan(
        host, _library_registry(), build_workspace((shared, host)), _NO_SENSOR_CHECK
    )
    assert result.diagnostics == ()
    assert [s.text for s in result.examples[0].steps] == [
        "I shelve 3 books",
        "I shelve 5 books",
        "I borrow a book",
    ]


def test_an_oath_that_plans_no_example_is_reported_once_at_its_first_heading() -> None:
    doc = parse("p.md", "Opening prose.\n\n# Prose\n\nI have 5 cukes in my belly.")
    (diagnostic,) = plan(doc, create_registry(), empty_workspace()).diagnostics
    assert diagnostic.code == "oath-without-examples"
    assert diagnostic.severity == "error"
    assert (diagnostic.span.start_line, diagnostic.span.start_col, diagnostic.span.end_line) == (3, 1, 3)


def test_an_oath_with_no_heading_is_reported_at_its_first_paragraph_an_empty_one_at_its_start() -> None:
    def at(source: str) -> list[tuple[str, int, int]]:
        diagnostics = plan(parse("p.md", source), create_registry(), empty_workspace()).diagnostics
        return [(d.code, d.span.start_line, d.span.end_offset) for d in diagnostics]

    assert at("\nJust prose.") == [("oath-without-examples", 2, 12)]
    assert at("") == [("oath-without-examples", 1, 0)]


# #220: an example in which every step is a stimulus checks nothing but that
# its steps don't throw.
_NO_SENSOR_MESSAGE = (
    "This example has no sensor, so it checks nothing but that its steps don't throw. "
    "Write a sensor for the outcome it describes."
)


def _bank():
    def step(r, expression: str, kind=None):
        return add_step(
            r,
            expression=expression,
            expression_source_file="bank.steps.py",
            expression_source_line=1,
            handler=_noop,
            kind=kind,
        )

    r = create_registry()
    r = step(r, "{word} deposits {int}", "stimulus")
    r = step(r, "{word} withdraws {int}", "stimulus")
    r = step(r, "{word}'s balance is {int}", "sensor")
    r = step(r, "{word} closes the account")
    r = step(r, "debtor owes creditor", "sensor")
    r = step(r, "debtor pays creditor", "stimulus")
    return r


def _without_sensor(source: str, levels=None, registry=None):
    planned = plan(parse("bank.md", source), registry or _bank(), empty_workspace(), levels)
    return [d for d in planned.diagnostics if d.code == "example-without-sensor"]


def test_an_example_in_which_every_step_is_a_stimulus_is_a_warning_over_the_whole_example() -> None:
    (found,) = _without_sensor("# Bank\n\nAlice deposits 100.\nAlice withdraws 30.\n")
    assert found.severity == "warning"
    assert found.code == "example-without-sensor"
    assert found.message == _NO_SENSOR_MESSAGE
    span = found.span
    assert (span.start_line, span.start_col, span.end_line, span.end_col) == (3, 1, 4, 20)


def test_the_level_decides_off_reports_nothing_warn_a_warning_error_an_error() -> None:
    source = "Alice deposits 100.\n"

    def at(level: str) -> list[str]:
        return [d.severity for d in _without_sensor(source, {"example-without-sensor": level})]

    assert at("off") == []
    assert at("warn") == ["warning"]
    assert at("error") == ["error"]
    assert [d.severity for d in _without_sensor(source, {})] == ["warning"]
    assert [d.severity for d in _without_sensor(source)] == ["warning"]


def test_an_example_with_a_sensor_is_not_reported_wherever_the_sensor_sits() -> None:
    assert _without_sensor("Alice deposits 100.\nAlice's balance is 70.\n") == []
    assert _without_sensor("Alice's balance is 70.\nAlice deposits 100.\n") == []


def test_each_example_without_a_sensor_is_reported_on_its_own_in_document_order() -> None:
    source = (
        "Alice deposits 100.\n\n---\n\nBob deposits 5.\nBob's balance is 70.\n\n---\n\n"
        "Carol withdraws 1.\n"
    )
    assert [d.span.start_line for d in _without_sensor(source)] == [1, 10]


def test_an_expected_to_fail_example_needs_no_sensor_its_failure_is_the_outcome() -> None:
    assert _without_sensor("Alice withdraws 30.\n\n```error\nInsufficient funds\n```\n") == []


# A step registered without a role settles nothing either way.
def test_an_example_holding_a_step_with_no_role_is_not_reported() -> None:
    assert _without_sensor("Alice deposits 100.\nAlice closes the account.\n") == []


# The ambiguous sentence is not planned, and it may be the sensor.
def test_no_example_is_reported_while_the_oath_has_an_error_at_any_level() -> None:
    registry = add_step(
        _bank(),
        expression="Alice's balance is 70",
        expression_source_file="more.steps.py",
        expression_source_line=1,
        handler=_noop,
        kind="sensor",
    )
    source = "Alice deposits 100.\nAlice's balance is 70.\n\n---\n\nBob deposits 5.\n"
    result = plan(
        parse("bank.md", source), registry, empty_workspace(), {"example-without-sensor": "error"}
    )
    assert [d.code for d in result.diagnostics] == ["ambiguous-match"]


def test_it_is_reported_after_every_other_diagnostic_of_the_oath() -> None:
    source = "- Alice deposits 100.\n\n<!-- @slow -->\n- Alice withdraws 30.\n"
    result = plan(parse("bank.md", source), _bank(), empty_workspace())
    assert [d.code for d in result.diagnostics] == [
        "tag-merges-into-example",
        "example-without-sensor",
    ]


def test_a_header_bound_table_is_reported_once_at_its_binding_paragraph() -> None:
    table = "\n\n| debtor | creditor |\n| --- | --- |\n| Alice | Bob |\n| Bob | Carol |\n"
    assert _without_sensor(f"debtor owes creditor{table}") == []
    (found,) = _without_sensor(f"debtor pays creditor{table}")
    span = found.span
    assert (span.start_line, span.start_col, span.end_line, span.end_col) == (1, 1, 1, 21)


def test_a_sensor_that_a_reference_splices_in_counts_for_the_example_it_joins() -> None:
    r = create_registry()
    r = add_step(r, expression="{word} borrows {string}", expression_source_file="s.py", expression_source_line=1, handler=_noop, kind="stimulus")
    r = add_step(r, expression="She owes {string}", expression_source_file="s.py", expression_source_line=2, handler=_noop, kind="sensor")
    docs = [
        parse("varar/fees.md", '# Fees\n\nMaya borrows "Emma".\n\n[Owing](./owing.md)\n'),
        parse("varar/owing.md", '# Owing\n\nShe owes "£2.50".\n'),
    ]
    p = plan(docs[0], r, build_workspace(docs))
    assert [s.step_def.kind for s in p.examples[0].steps] == ["stimulus", "sensor"]
    assert p.diagnostics == ()
