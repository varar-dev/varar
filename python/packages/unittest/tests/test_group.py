"""VARAR_GROUP filters a unittest run (ADR 0020): the group's examples run,
every other one is skipped with unittest's own skip and recorded as
``skipped``, and the results go under ``.varar/<group>/``."""
from __future__ import annotations

import json

import pytest


STEPS = """\
from varar import steps

def state(run):
    return {"n": 0, "group": run.group}

param, stimulus, sensor = steps(state)

@stimulus("I add {int}")
def _(state, n):
    return {**state, "n": state["n"] + n}

@sensor("the total is {int}")
def _(state, expected):
    return state["n"]

@sensor("the group is {word}")
def _(state, group):
    return state["group"] or "none"
"""

CONFIG = """\
{"docs": {"include": ["features/**/*.md"], "exclude": []},
 "steps": ["steps/**/*.steps.py"],
 "groups": {
   "smoke": {"select": "tag", "tags": ["smoke"]},
   "picked": {"select": "file", "path": "picked.select"}
 }}
"""

OATH = """\
# Vault

<!-- @smoke -->
I add 2, and the total is 2. The group is smoke.

---

I add 3, and the total is 3.
"""


@pytest.fixture
def written(monkeypatch):
    """The results the collector would write at exit, captured instead: the
    real flush is an atexit hook."""
    collectors: list = []
    monkeypatch.setattr(
        "varar_unittest.atexit.register", lambda fn, root: collectors.append((fn, root))
    )
    return collectors


def _write(harness, oath=OATH):
    harness.write("varar.config.json", CONFIG)
    harness.write("steps/calc.steps.py", STEPS)
    harness.write("features/vault.md", oath)


def test_a_group_run_skips_the_examples_outside_it_and_records_them(
    harness, monkeypatch, written
):
    _write(harness)
    monkeypatch.setenv("VARAR_GROUP", "smoke")
    result, output = harness.generate_and_run()
    assert result.testsRun == 2
    assert not result.failures and not result.errors
    assert [reason for _, reason in result.skipped] == ["not in the group picked with VARAR_GROUP"]
    [(flush, root)] = written
    flush(root)
    results = json.loads(
        (harness.root / ".varar/smoke/features/vault.md.json").read_text(encoding="utf-8")
    )
    assert results["group"] == "smoke"
    assert [e["status"] for e in results["examples"]] == ["passed", "skipped"]
    assert not (harness.root / ".varar/features/vault.md.json").exists()


def test_without_a_group_every_example_runs_and_the_factory_sees_none(
    harness, monkeypatch, written
):
    monkeypatch.delenv("VARAR_GROUP", raising=False)
    _write(harness, OATH.replace("The group is smoke.", "The group is none."))
    result, _ = harness.generate_and_run()
    assert result.testsRun == 2
    assert not result.failures and not result.errors and not result.skipped


def test_an_unknown_group_fails_before_any_example_runs(harness, monkeypatch, written):
    _write(harness)
    monkeypatch.setenv("VARAR_GROUP", "no-such-group")
    with pytest.raises(ValueError, match="VARAR_GROUP=no-such-group names no group"):
        harness.generate()
    assert written == []


def test_a_selection_line_of_an_oath_that_selects_nothing_fails_that_oath(
    harness, monkeypatch, written
):
    _write(harness)
    harness.write("picked.select", "features/vault.md\tno such key\n")
    monkeypatch.setenv("VARAR_GROUP", "picked")
    result, output = harness.generate_and_run()
    assert len(result.failures) == 1
    assert len(result.skipped) == 2
    assert 'picked.select:1: no example in features/vault.md has the key "no such key"' in output
