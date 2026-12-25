"""Drift gate through the pytest plugin (mirrors the TypeScript vitest adapter's drift tests)."""
import json

from varar_core.drift import LOCK_HEADER, LockFile, parse_lock_file

STEPS = '''
from varar import steps
param, stimulus, sensor = steps(lambda: {"n": 0})
@stimulus("I add {int}")
def _(state, n):
    return {"n": state["n"] + n}
'''

VAR_CONFIG = """\
{"docs": {"include": ["features/**/*.md"], "exclude": []},
 "steps": ["steps/**/*.steps.py"]}
"""


def _project(pytester):
    (pytester.path / "varar.config.json").write_text(VAR_CONFIG, encoding="utf-8")
    (pytester.path / "steps").mkdir(exist_ok=True)
    (pytester.path / "steps/calc.steps.py").write_text(STEPS.strip(), encoding="utf-8")
    (pytester.path / "features").mkdir(exist_ok=True)


def _write_lock(pytester, *lines: str) -> None:
    text = "\n".join((LOCK_HEADER, *lines)) + "\n"
    (pytester.path / "varar.lock").write_text(text, encoding="utf-8")


def _lock(pytester) -> LockFile:
    lock = parse_lock_file((pytester.path / "varar.lock").read_text(encoding="utf-8"))
    assert lock is not None
    return lock


def test_first_run_records_the_baseline_and_passes(pytester):
    _project(pytester)
    (pytester.path / "features/calc.md").write_text("I add 2\n", encoding="utf-8")
    result = pytester.runpytest("-v")
    result.assert_outcomes(passed=1)
    assert (pytester.path / "varar.lock").read_text(encoding="utf-8") == (
        f"{LOCK_HEADER}\nfeatures/calc.md\tI add 2\n"
    )


def test_a_paragraph_that_stopped_matching_drifts_and_fails(pytester):
    _project(pytester)
    # Prose now; the baseline says it was an example. The oath keeps one live
    # example, so drift is the only thing wrong with it.
    (pytester.path / "features/vault.md").write_text("I add 2\n\n---\n\nThe vault is sealed.\n", encoding="utf-8")
    _write_lock(pytester, "features/vault.md\tI add 2", "features/vault.md\tThe vault is sealed")
    before = (pytester.path / "varar.lock").read_text(encoding="utf-8")
    result = pytester.runpytest("-v")
    result.assert_outcomes(passed=1, failed=1)
    result.stdout.fnmatch_lines(["*varar:drift*"])
    # Unacknowledged drift leaves the baseline untouched.
    assert (pytester.path / "varar.lock").read_text(encoding="utf-8") == before


def test_var_update_accepts_drift(pytester):
    _project(pytester)
    (pytester.path / "features/vault.md").write_text("I add 2\n\n---\n\nThe vault is sealed.\n", encoding="utf-8")
    _write_lock(pytester, "features/vault.md\tI add 2", "features/vault.md\tThe vault is sealed")
    result = pytester.runpytest("--varar-update")
    result.assert_outcomes(passed=1)
    assert _lock(pytester).oaths["features/vault.md"].paragraphs == ("I add 2",)


# ADR 0017: a version 2 varar.lock.json still gates while it is the only lock,
# and the first writing run replaces it with varar.lock.
def test_a_legacy_lock_json_still_gates_drift(pytester):
    _project(pytester)
    (pytester.path / "features/vault.md").write_text("I add 2\n\n---\n\nThe vault is sealed.\n", encoding="utf-8")
    legacy = {
        "version": 2,
        "oaths": {
            "features/vault.md": {
                "sourceHash": "fnv1a:0",
                "examples": [
                    {"name": "I add 2", "line": 1},
                    {"name": "The vault is sealed", "line": 5},
                ],
            }
        },
    }
    (pytester.path / "varar.lock.json").write_text(json.dumps(legacy), encoding="utf-8")
    result = pytester.runpytest("-v")
    result.assert_outcomes(passed=1, failed=1)
    result.stdout.fnmatch_lines(["*varar:drift*"])


def test_a_clean_run_migrates_a_legacy_lock_json_to_varar_lock(pytester):
    _project(pytester)
    (pytester.path / "features/calc.md").write_text("I add 2\n", encoding="utf-8")
    legacy = {
        "version": 2,
        "oaths": {
            "features/calc.md": {
                "sourceHash": "fnv1a:0",
                "examples": [{"name": "I add 2", "line": 1}],
            }
        },
    }
    (pytester.path / "varar.lock.json").write_text(json.dumps(legacy), encoding="utf-8")
    pytester.runpytest("-v").assert_outcomes(passed=1)
    assert not (pytester.path / "varar.lock.json").exists()
    assert _lock(pytester).oaths["features/calc.md"].paragraphs == ("I add 2",)


def _write_baseline_with_stale_path(pytester):
    """A baseline naming an oath the docs globs no longer match (#70)."""
    _write_lock(pytester, "features/calc.md", "moved-away.md")


def test_a_plain_run_keeps_a_stale_baseline_path(pytester):
    _project(pytester)
    (pytester.path / "features/calc.md").write_text("I add 2\n", encoding="utf-8")
    _write_baseline_with_stale_path(pytester)

    pytester.runpytest("-v").assert_outcomes(passed=1)

    # Removal stays an explicit act — nothing is deleted behind the author's back.
    assert sorted(_lock(pytester).oaths) == ["features/calc.md", "moved-away.md"]


def test_varar_update_prunes_a_baseline_path_the_globs_no_longer_match(pytester, monkeypatch):
    _project(pytester)
    (pytester.path / "features/calc.md").write_text("I add 2\n", encoding="utf-8")
    _write_baseline_with_stale_path(pytester)
    monkeypatch.setenv("VARAR_UPDATE", "1")

    pytester.runpytest("-v").assert_outcomes(passed=1)

    assert list(_lock(pytester).oaths) == ["features/calc.md"]


def test_a_filtered_run_does_not_prune_the_oaths_it_filtered_out(pytester, monkeypatch):
    _project(pytester)
    (pytester.path / "features/calc.md").write_text("I add 2\n", encoding="utf-8")
    (pytester.path / "features/other.md").write_text("I add 3\n", encoding="utf-8")
    monkeypatch.setenv("VARAR_UPDATE", "1")
    pytester.runpytest("-v")
    assert sorted(_lock(pytester).oaths) == ["features/calc.md", "features/other.md"]

    # Collecting one file is a partial view of the oath set. Pruning against it
    # would delete a live baseline, so the predicate is the config globs.
    pytester.runpytest("-v", "features/calc.md").assert_outcomes(passed=1)

    assert sorted(_lock(pytester).oaths) == ["features/calc.md", "features/other.md"]


# #120: a paragraph that starts matching a step is reported when the baseline
# is rewritten — never gated.
def test_a_paragraph_that_became_an_example_is_reported_when_the_baseline_is_rewritten(
    pytester,
):
    _project(pytester)
    (pytester.path / "features/calc.md").write_text(
        "I add 2\n\nTotals grow. I add 7.\n", encoding="utf-8"
    )
    _write_lock(pytester, "features/calc.md\tI add 2")
    result = pytester.runpytest("-v")
    result.assert_outcomes(passed=1)
    result.stdout.fnmatch_lines(
        [
            'varar: features/calc.md:3 became an example: "Totals grow. I add 7"'
            " — if that sentence is explanation, reword it so it matches no step"
        ]
    )
