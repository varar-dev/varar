"""test_drift.py — port of typescript/packages/core/tests/drift.test.ts."""
from __future__ import annotations

import json

from varar_core.drift import (
    LOCK_HEADER,
    OathBaseline,
    LockFile,
    derive_oath_baseline,
    detect_drift,
    drift_diagnostics,
    NewExample,
    live_examples,
    new_example_notice,
    new_examples,
    parse_lock_file,
    prune_baselines,
    prune_lock_file,
    reconcile_drift,
    stringify_lock_file,
)
from varar_core.parse import parse
from varar_core.plan import plan
from varar_core.registry import add_step, create_registry
from varar_core.reference import build_workspace, empty_workspace


def _noop(*_args: object, **_kwargs: object) -> None:
    pass


def _reg(with_step: bool = True):
    r = create_registry()
    if with_step:
        r = add_step(
            r,
            expression="I withdraw {int}",
            expression_source_file="steps.ts",
            expression_source_line=1,
            handler=_noop,
            kind="stimulus",
        )
    return r


def _roman_reg(with_step: bool = True):
    r = create_registry()
    if with_step:
        r = add_step(
            r,
            expression="a decimal and a roman number",
            expression_source_file="steps.ts",
            expression_source_line=1,
            handler=_noop,
            kind="sensor",
        )
    return r


def _bare(drifts) -> list[tuple[str, int]]:
    return [(d.name, d.line) for d in drifts]


class MemoryStore:
    def __init__(self, initial: str | None = None) -> None:
        self.contents = initial

    def read(self) -> str | None:
        return self.contents

    def write(self, contents: str) -> None:
        self.contents = contents


def test_live_examples_records_one_entry_per_example_producing_paragraph() -> None:
    doc = parse("w.md", "I withdraw 40.")
    assert live_examples(doc, plan(doc, _reg(), empty_workspace())) == ("I withdraw 40",)


def test_a_never_matched_paragraph_is_not_a_live_example() -> None:
    doc = parse("w.md", "Just some prose.")
    assert live_examples(doc, plan(doc, _reg(), empty_workspace())) == ()


def test_derive_oath_baseline_records_the_live_paragraph_texts_and_nothing_else() -> None:
    doc = parse("w.md", "I withdraw 40.")
    baseline = derive_oath_baseline(doc, plan(doc, _reg(), empty_workspace()))
    assert baseline == OathBaseline(paragraphs=("I withdraw 40",))


def test_no_baseline_means_no_drift() -> None:
    doc = parse("w.md", "I withdraw 40.")
    assert detect_drift(None, doc, plan(doc, _reg(), empty_workspace())) == ()


def test_an_unchanged_oath_and_steps_have_no_drift() -> None:
    doc = parse("w.md", "I withdraw 40.")
    baseline = derive_oath_baseline(doc, plan(doc, _reg(), empty_workspace()))
    assert detect_drift(baseline, doc, plan(doc, _reg(), empty_workspace())) == ()


def test_a_renamed_step_drifts_matched_by_name() -> None:
    doc = parse("w.md", "I withdraw 40.")
    baseline = derive_oath_baseline(doc, plan(doc, _reg(True), empty_workspace()))
    drift = detect_drift(baseline, doc, plan(doc, _reg(False), empty_workspace()))
    assert _bare(drift) == [("I withdraw 40", 1)]


def test_an_in_place_typo_drifts() -> None:
    before_doc = parse("w.md", "I withdraw 40.")
    baseline = derive_oath_baseline(before_doc, plan(before_doc, _reg(), empty_workspace()))
    after_doc = parse("w.md", "I withdrraw 40.")
    drift = detect_drift(baseline, after_doc, plan(after_doc, _reg(), empty_workspace()))
    assert _bare(drift) == [("I withdraw 40", 1)]


def test_a_deleted_paragraph_is_not_drift() -> None:
    before_doc = parse("w.md", "I withdraw 40.")
    baseline = derive_oath_baseline(before_doc, plan(before_doc, _reg(), empty_workspace()))
    after_doc = parse("w.md", "")
    assert detect_drift(baseline, after_doc, plan(after_doc, _reg(), empty_workspace())) == ()


def test_moving_and_rewording_a_still_matching_example_does_not_drift() -> None:
    before_doc = parse("w.md", "I withdraw 40.\n\nI withdraw 10.")
    baseline = derive_oath_baseline(before_doc, plan(before_doc, _reg(), empty_workspace()))
    after_doc = parse("w.md", "I withdraw 11.\n\nI withdraw 40.")
    assert detect_drift(baseline, after_doc, plan(after_doc, _reg(), empty_workspace())) == ()


def test_move_plus_reword_plus_prose_on_old_line_does_not_false_positive() -> None:
    before_doc = parse("w.md", "I withdraw 40.")
    baseline = derive_oath_baseline(before_doc, plan(before_doc, _reg(), empty_workspace()))
    after_doc = parse("w.md", "Just some notes.\n\nI withdraw 41.")
    assert detect_drift(baseline, after_doc, plan(after_doc, _reg(), empty_workspace())) == ()


def test_a_paragraph_rewritten_past_recognition_is_remove_add_not_drift() -> None:
    before_doc = parse("w.md", "I withdraw 40.")
    baseline = derive_oath_baseline(before_doc, plan(before_doc, _reg(), empty_workspace()))
    after_doc = parse("w.md", "The branch closed years ago.")
    assert detect_drift(baseline, after_doc, plan(after_doc, _reg(), empty_workspace())) == ()


_ROMAN = (
    "Each row gives a decimal and a roman number:\n\n"
    "| decimal | roman |\n| ------: | :---- |\n| 3 | III |\n| 9 | IX |\n"
)


def test_header_bound_table_records_its_binding_paragraph_once() -> None:
    doc = parse("r.md", _ROMAN)
    assert live_examples(doc, plan(doc, _roman_reg(), empty_workspace())) == (
        "Each row gives a decimal and a roman number:",
    )


def test_a_header_bound_binding_paragraph_that_stops_matching_drifts() -> None:
    doc = parse("r.md", _ROMAN)
    baseline = derive_oath_baseline(doc, plan(doc, _roman_reg(True), empty_workspace()))
    drift = detect_drift(baseline, doc, plan(doc, _roman_reg(False), empty_workspace()))
    assert _bare(drift) == [("Each row gives a decimal and a roman number:", 1)]


def test_drift_diagnostics_are_error_severity() -> None:
    doc = parse("w.md", "I withdraw 40.")
    baseline = derive_oath_baseline(doc, plan(doc, _reg(True), empty_workspace()))
    diags = drift_diagnostics(detect_drift(baseline, doc, plan(doc, _reg(False), empty_workspace())))
    assert len(diags) == 1
    assert diags[0].severity == "error"
    assert diags[0].code == "drift"
    assert "I withdraw 40" in diags[0].message


def test_reconcile_records_on_first_run_then_reports_and_preserves_on_drift() -> None:
    source = "I withdraw 40."
    doc = parse("w.md", source)
    store = MemoryStore()
    assert reconcile_drift(store, "w.md", doc, plan(doc, _reg(True), empty_workspace())) == ()
    lock = parse_lock_file(store.contents or "")
    assert lock is not None
    assert lock.oaths["w.md"].paragraphs == ("I withdraw 40",)
    before = store.contents
    drift = reconcile_drift(store, "w.md", doc, plan(doc, _reg(False), empty_workspace()))
    assert _bare(drift) == [("I withdraw 40", 1)]
    assert store.contents == before  # baseline untouched while drift unacknowledged


def test_reconcile_update_mode_accepts_drift() -> None:
    source = "I withdraw 40."
    doc = parse("w.md", source)
    store = MemoryStore()
    reconcile_drift(store, "w.md", doc, plan(doc, _reg(True), empty_workspace()))
    drift = reconcile_drift(
        store, "w.md", doc, plan(doc, _reg(False), empty_workspace()), update=True
    )
    assert drift == ()
    lock = parse_lock_file(store.contents or "")
    assert lock is not None
    assert lock.oaths["w.md"].paragraphs == ()


def test_the_lock_header_is_exact() -> None:
    assert LOCK_HEADER == (
        "# varar.lock v3 — generated by Varar; commit it. "
        "See https://varar.dev/reference/examples/#drift-detection"
    )


def test_parse_round_trips_a_valid_lock() -> None:
    lock = LockFile(
        version=3,
        oaths={
            "library.md": OathBaseline(paragraphs=("I check out", "I return it", "I check out")),
            "consumed.md": OathBaseline(paragraphs=()),
        },
    )
    assert parse_lock_file(stringify_lock_file(lock)) == lock


def test_stringify_writes_one_paragraph_per_line_paths_sorted_a_bare_path_for_none() -> None:
    lock = LockFile(
        version=3,
        oaths={
            "zebra.md": OathBaseline(paragraphs=("I stripe", "I gallop")),
            "alpha.md": OathBaseline(paragraphs=()),
        },
    )
    assert stringify_lock_file(lock) == (
        f"{LOCK_HEADER}\nalpha.md\nzebra.md\tI stripe\nzebra.md\tI gallop\n"
    )


def test_parse_ignores_blank_and_comment_lines_and_crlf_line_endings() -> None:
    text = f"{LOCK_HEADER}\r\n\r\n# a note\r\nw.md\tI withdraw 40\r\n"
    assert parse_lock_file(text) == LockFile(
        version=3, oaths={"w.md": OathBaseline(paragraphs=("I withdraw 40",))}
    )


def test_parse_rejects_malformed_input() -> None:
    assert parse_lock_file("not a lock") is None
    assert parse_lock_file("w.md\tI withdraw 40\n") is None  # no header
    assert parse_lock_file(f"{LOCK_HEADER}\n\tI withdraw 40\n") is None  # no path
    assert parse_lock_file("{}") is None  # JSON, but not a version 2 lock
    assert parse_lock_file('{"version":1,"specs":{}}') is None  # old version-1 format
    assert parse_lock_file("{not json") is None


# ADR 0017: a version 2 varar.lock.json still reads while a project migrates.
# Only the names survive; sourceHash was never read and line only broke ties.
def test_parse_reads_a_version_2_lock_json_as_paragraph_texts() -> None:
    legacy = json.dumps(
        {
            "version": 2,
            "oaths": {
                "w.md": {
                    "sourceHash": "fnv1a:1a2b3c4d",
                    "examples": [
                        {"name": "I withdraw 40", "line": 1},
                        {"name": "I withdraw 10", "line": 3},
                    ],
                }
            },
        }
    )
    assert parse_lock_file(legacy) == LockFile(
        version=3,
        oaths={"w.md": OathBaseline(paragraphs=("I withdraw 40", "I withdraw 10"))},
    )


# Without `line`, repeated paragraphs pair up by occurrence: the k-th repeat in
# the lock is the k-th equally similar paragraph in the document, so each one
# drifts at its own place instead of all of them at the first copy.
def test_repeated_paragraphs_that_stop_matching_each_drift_at_their_own_occurrence() -> None:
    source = "I withdraw 40.\n\n---\n\nI withdraw 40.\n\n---\n\nI withdraw 40."
    doc = parse("w.md", source)
    baseline = derive_oath_baseline(doc, plan(doc, _reg(True), empty_workspace()))
    assert baseline.paragraphs == ("I withdraw 40", "I withdraw 40", "I withdraw 40")
    drift = detect_drift(baseline, doc, plan(doc, _reg(False), empty_workspace()))
    assert _bare(drift) == [("I withdraw 40", 1), ("I withdraw 40", 5), ("I withdraw 40", 9)]


def test_a_lock_listing_a_paragraph_more_often_than_the_document_reuses_the_last_copy() -> None:
    doc = parse("w.md", "I withdraw 40.")
    baseline = OathBaseline(paragraphs=("I withdraw 40", "I withdraw 40"))
    drift = detect_drift(baseline, doc, plan(doc, _reg(False), empty_workspace()))
    assert _bare(drift) == [("I withdraw 40", 1), ("I withdraw 40", 1)]


# ---- Merged examples keep per-paragraph drift granularity (ADR 0012) -------


def _deposit_withdraw_reg(with_deposit: bool = True):
    r = create_registry()
    if with_deposit:
        r = add_step(
            r,
            expression="I deposit {int}",
            expression_source_file="steps.ts",
            expression_source_line=1,
            handler=_noop,
            kind="stimulus",
        )
    r = add_step(
        r,
        expression="I withdraw {int}",
        expression_source_file="steps.ts",
        expression_source_line=2,
        handler=_noop,
        kind="stimulus",
    )
    return r


def test_two_list_items_that_merge_are_each_recorded_as_a_live_baseline_entry() -> None:
    source = "- I deposit 100.\n- I withdraw 40."
    doc = parse("w.md", source)
    plan1 = plan(doc, _deposit_withdraw_reg(), empty_workspace())
    # One planned example (the two items merged), but two live entries.
    assert len(plan1.examples) == 1
    assert live_examples(doc, plan1) == ("I deposit 100", "I withdraw 40")


# ADR 0022: the baseline lists paragraphs, not examples, so it is the same
# whether two paragraphs are one example or two.
def test_two_paragraphs_that_are_two_examples_leave_the_same_baseline() -> None:
    source = "I deposit 100.\n\nI withdraw 40."
    doc = parse("w.md", source)
    plan1 = plan(doc, _deposit_withdraw_reg(), empty_workspace())
    assert len(plan1.examples) == 2
    assert live_examples(doc, plan1) == ("I deposit 100", "I withdraw 40")
    merged = OathBaseline(paragraphs=("I deposit 100", "I withdraw 40"))
    assert detect_drift(merged, doc, plan1) == ()
    assert new_examples(merged, doc, plan1) == ()


def test_deleting_one_step_def_of_a_merged_example_drifts_only_the_now_prose_paragraph() -> None:
    source = "I deposit 100.\n\nI withdraw 40."
    doc = parse("w.md", source)
    baseline = derive_oath_baseline(doc, plan(doc, _deposit_withdraw_reg(True), empty_workspace()))
    # The deposit step is gone: its paragraph becomes prose, splitting the
    # example. The withdraw paragraph is still live; the deposit one drifts.
    drift = detect_drift(baseline, doc, plan(doc, _deposit_withdraw_reg(False), empty_workspace()))
    assert _bare(drift) == [("I deposit 100", 1)]


def _lock_with_stale_path() -> str:
    """A lock carrying two oaths, one of which the docs globs no longer match.

    The state a deleted or moved .md leaves behind (#70).
    """
    doc = parse("w.md", "I withdraw 40.")
    baseline = derive_oath_baseline(doc, plan(doc, _reg(), empty_workspace()))
    return stringify_lock_file(LockFile(version=3, oaths={"varar/w.md": baseline, "w.md": baseline}))


def test_prune_lock_file_keeps_only_the_paths_it_is_given() -> None:
    lock = parse_lock_file(_lock_with_stale_path())
    assert lock is not None
    assert list(prune_lock_file(lock, ["varar/w.md"]).oaths) == ["varar/w.md"]


def test_prune_lock_file_is_a_no_op_when_every_path_is_still_live() -> None:
    lock = parse_lock_file(_lock_with_stale_path())
    assert lock is not None
    assert prune_lock_file(lock, ["varar/w.md", "w.md"]) == lock


def test_prune_baselines_reports_stale_paths_without_update_and_does_not_write() -> None:
    store = MemoryStore(_lock_with_stale_path())
    before = store.contents

    assert prune_baselines(store, ["varar/w.md"]) == ("w.md",)
    # Reporting is not deleting: nothing is removed behind the author's back.
    assert store.contents == before


def test_prune_baselines_drops_stale_paths_under_update() -> None:
    store = MemoryStore(_lock_with_stale_path())

    assert prune_baselines(store, ["varar/w.md"], update=True) == ("w.md",)
    lock = parse_lock_file(store.contents or "")
    assert lock is not None
    assert list(lock.oaths) == ["varar/w.md"]


def test_prune_baselines_leaves_a_lock_with_no_stale_paths_untouched() -> None:
    store = MemoryStore(_lock_with_stale_path())
    before = store.contents

    assert prune_baselines(store, ["varar/w.md", "w.md"], update=True) == ()
    # Byte-identical, not merely equivalent — an unnecessary rewrite would show
    # up as a spurious diff in every consumer's working tree.
    assert store.contents == before


def test_prune_baselines_is_a_no_op_when_there_is_no_baseline_yet() -> None:
    store = MemoryStore()
    assert prune_baselines(store, ["varar/w.md"], update=True) == ()
    assert store.contents is None


# ---- Consumed sections (ADR 0016) are neither live nor drifted (#117) -------


def _market_reg(with_buy: bool = True):
    r = add_step(
        create_registry(),
        expression="the market is open",
        expression_source_file="steps.ts",
        expression_source_line=1,
        handler=_noop,
        kind="stimulus",
    )
    if with_buy:
        r = add_step(
            r,
            expression="I buy {int} shares",
            expression_source_file="steps.ts",
            expression_source_line=2,
            handler=_noop,
            kind="stimulus",
        )
    return r


HOISTED = (
    "## The market\n\nNow the market is open.\n\n"
    "## Buying\n\n[The market](#the-market)\n\nI buy 3 shares.\n"
)


def test_hoisting_setup_into_a_same_file_referenced_section_is_not_drift() -> None:
    before = "## Buying\n\nNow the market is open. I buy 3 shares.\n"
    before_doc = parse("m.md", before)
    baseline = derive_oath_baseline(
        before_doc, plan(before_doc, _market_reg(), build_workspace([before_doc]))
    )
    doc = parse("m.md", HOISTED)
    # The old paragraph's closest match is now the consumed setup sentence: it
    # still runs, spliced in at the reference, so nothing drifted.
    assert detect_drift(baseline, doc, plan(doc, _market_reg(), build_workspace([doc]))) == ()


def test_a_consumed_section_is_not_recorded_as_when_the_whole_file_is_referenced() -> None:
    doc = parse("m.md", HOISTED)
    p = plan(doc, _market_reg(), build_workspace([doc]))
    assert [HOISTED[s.start_offset : s.end_offset] for s in p.consumed] == [
        "Now the market is open."
    ]
    assert live_examples(doc, p) == ("[The market](#the-market)", "I buy 3 shares")


def test_a_paragraph_outside_the_consumed_section_still_drifts() -> None:
    doc = parse("m.md", HOISTED)
    baseline = derive_oath_baseline(doc, plan(doc, _market_reg(True), build_workspace([doc])))
    drift = detect_drift(baseline, doc, plan(doc, _market_reg(False), build_workspace([doc])))
    assert _bare(drift) == [("I buy 3 shares", 9)]


# ---- New examples: the inverse of drift (#120) ------------------------------


def _sensor_reg(expression: str):
    return add_step(
        create_registry(),
        expression=expression,
        expression_source_file="steps.ts",
        expression_source_line=1,
        handler=_noop,
        kind="sensor",
    )


CAPTURE = (
    "A buyer pays once. When the payment is captured, each owner is due their share.\n\n"
    "Maya pays, and the payment should be captured.\n"
)


def test_a_rename_that_turns_explanation_into_an_example_reports_it_as_new() -> None:
    doc = parse("t.md", CAPTURE)
    before = _sensor_reg("the payment should be captured")
    baseline = derive_oath_baseline(doc, plan(doc, before, empty_workspace()))
    assert baseline.paragraphs == ("Maya pays, and the payment should be captured",)
    # Renamed to read as a claim. The example itself no longer matches (that is
    # drift), and the intro paragraph now does — nobody edited it.
    after = _sensor_reg("the payment is captured")
    assert new_examples(baseline, doc, plan(doc, after, empty_workspace())) == (
        NewExample(
            text="A buyer pays once. When the payment is captured, each owner is due their share",
            line=1,
        ),
    )


def test_an_example_the_baseline_already_knows_even_reworded_is_not_new() -> None:
    doc = parse("w.md", "I withdraw 40.")
    baseline = OathBaseline(paragraphs=("I withdraw 41",))
    assert new_examples(baseline, doc, plan(doc, _reg(), empty_workspace())) == ()


def test_nothing_is_new_on_a_first_run_when_there_is_no_baseline() -> None:
    doc = parse("w.md", "I withdraw 40.")
    assert new_examples(None, doc, plan(doc, _reg(), empty_workspace())) == ()


def test_the_new_example_notice_names_the_oath_line_and_paragraph() -> None:
    assert (
        new_example_notice("varar/t.md", NewExample(text="When the payment is captured", line=1))
        == 'varar: varar/t.md:1 became an example: "When the payment is captured"'
        " \u2014 if that sentence is explanation, reword it so it matches no step"
    )


def test_reconcile_drift_reports_new_examples_only_when_it_rewrites_the_baseline() -> None:
    store = MemoryStore()
    doc = parse("t.md", CAPTURE)
    seen: list[NewExample] = []
    # First run: no baseline, nothing is new.
    reconcile_drift(
        store, "t.md", doc, plan(doc, _sensor_reg("the payment should be captured"), empty_workspace()),
        on_new_example=seen.append,
    )
    assert seen == []
    # The rename drifts the example, so the baseline is not rewritten: no notice.
    after = plan(doc, _sensor_reg("the payment is captured"), empty_workspace())
    reconcile_drift(store, "t.md", doc, after, on_new_example=seen.append)
    assert seen == []
    # Accepting it rewrites the baseline, and the intro is reported.
    reconcile_drift(store, "t.md", doc, after, update=True, on_new_example=seen.append)
    assert [e.line for e in seen] == [1]
