"""Drift gate through the unittest adapter."""
from __future__ import annotations

import json

from varar_core.drift import LOCK_HEADER, LockFile, parse_lock_file

STEPS = """\
from varar import steps
param, stimulus, sensor = steps(lambda: {"n": 0})
@stimulus("I add {int}")
def _(state, n):
    return {"n": state["n"] + n}
"""

VAR_CONFIG = """\
{"docs": {"include": ["features/**/*.md"], "exclude": []},
 "steps": ["steps/**/*.steps.py"]}
"""


def _project(harness, oath_rel: str, oath: str) -> None:
    harness.write("varar.config.json", VAR_CONFIG)
    harness.write("steps/calc.steps.py", STEPS)
    harness.write(oath_rel, oath)


def _write_lock(harness, *lines: str) -> None:
    harness.write("varar.lock", "\n".join((LOCK_HEADER, *lines)) + "\n")


def _lock(harness) -> LockFile:
    lock = parse_lock_file((harness.root / "varar.lock").read_text(encoding="utf-8"))
    assert lock is not None
    return lock


def test_first_run_records_the_baseline(harness):
    _project(harness, "features/calc.md", "I add 2\n")
    result, _ = harness.generate_and_run()
    assert result.wasSuccessful()
    assert (harness.root / "varar.lock").read_text(encoding="utf-8") == (
        f"{LOCK_HEADER}\nfeatures/calc.md\tI add 2\n"
    )


def test_a_paragraph_that_stopped_matching_drifts_and_fails(harness):
    _project(harness, "features/vault.md", "The vault is sealed.\n")
    _write_lock(harness, "features/vault.md\tThe vault is sealed")
    before = (harness.root / "varar.lock").read_text(encoding="utf-8")
    result, output = harness.generate_and_run()
    assert not result.wasSuccessful()
    assert "The vault is sealed" in output
    # Unacknowledged drift leaves the baseline untouched.
    assert (harness.root / "varar.lock").read_text(encoding="utf-8") == before


def test_var_update_accepts_drift(harness, monkeypatch):
    monkeypatch.setenv("VARAR_UPDATE", "1")
    # One live example stays, so accepting the drift leaves a passing oath.
    _project(harness, "features/vault.md", "I add 2\n\n---\n\nThe vault is sealed.\n")
    _write_lock(harness, "features/vault.md\tI add 2", "features/vault.md\tThe vault is sealed")
    result, _ = harness.generate_and_run()
    assert result.wasSuccessful()
    assert _lock(harness).oaths["features/vault.md"].paragraphs == ("I add 2",)


# ADR 0017: the first writing run replaces a version 2 varar.lock.json.
def test_a_clean_run_migrates_a_legacy_lock_json_to_varar_lock(harness):
    _project(harness, "features/calc.md", "I add 2\n")
    legacy = {
        "version": 2,
        "oaths": {
            "features/calc.md": {
                "sourceHash": "fnv1a:0",
                "examples": [{"name": "I add 2", "line": 1}],
            }
        },
    }
    harness.write("varar.lock.json", json.dumps(legacy))
    result, _ = harness.generate_and_run()
    assert result.wasSuccessful()
    assert not (harness.root / "varar.lock.json").exists()
    assert _lock(harness).oaths["features/calc.md"].paragraphs == ("I add 2",)


def _baseline_with_stale_path(harness) -> None:
    """A baseline naming an oath the docs globs no longer match (#70)."""
    _write_lock(harness, "features/calc.md", "moved-away.md")


def test_a_plain_run_keeps_a_stale_baseline_path(harness):
    _project(harness, "features/calc.md", "I add 2\n")
    _baseline_with_stale_path(harness)

    result, _ = harness.generate_and_run()

    assert result.wasSuccessful()
    # Removal stays an explicit act — nothing is deleted behind the author's back.
    assert sorted(_lock(harness).oaths) == ["features/calc.md", "moved-away.md"]


def test_var_update_prunes_a_baseline_path_the_globs_no_longer_match(harness, monkeypatch):
    monkeypatch.setenv("VARAR_UPDATE", "1")
    _project(harness, "features/calc.md", "I add 2\n")
    _baseline_with_stale_path(harness)

    result, _ = harness.generate_and_run()

    assert result.wasSuccessful()
    assert list(_lock(harness).oaths) == ["features/calc.md"]


# #120: a paragraph that starts matching a step is reported on stderr when the
# baseline is rewritten — never gated.
def test_a_paragraph_that_became_an_example_is_reported_when_the_baseline_is_rewritten(
    harness, capsys
):
    _project(harness, "features/calc.md", "I add 2\n\nTotals grow. I add 7.\n")
    _write_lock(harness, "features/calc.md\tI add 2")
    result, _ = harness.generate_and_run()
    assert result.wasSuccessful()
    assert capsys.readouterr().err == (
        'varar: features/calc.md:3 became an example: "Totals grow. I add 7"'
        " — if that sentence is explanation, reword it so it matches no step\n"
    )
