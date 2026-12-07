"""VARAR_GROUP filters a pytest run (ADR 0020): the group's examples run, every
other one is skipped with pytest's own skip and recorded as ``skipped``, and
the results go under ``.varar/<group>/``."""
import json

STEPS = '''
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
'''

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


def _project(pytester, oath=OATH):
    (pytester.path / "varar.config.json").write_text(CONFIG, encoding="utf-8")
    (pytester.path / "steps").mkdir(exist_ok=True)
    (pytester.path / "steps/calc.steps.py").write_text(STEPS.strip(), encoding="utf-8")
    (pytester.path / "features").mkdir(exist_ok=True)
    (pytester.path / "features/vault.md").write_text(oath, encoding="utf-8")


def _results(pytester, group):
    path = pytester.path / ".varar" / group / "features/vault.md.json"
    return json.loads(path.read_text(encoding="utf-8"))


def test_a_group_run_skips_the_examples_outside_it_and_records_them(pytester, monkeypatch):
    _project(pytester)
    monkeypatch.setenv("VARAR_GROUP", "smoke")
    result = pytester.runpytest("-rs")
    result.assert_outcomes(passed=1, skipped=1)
    result.stdout.fnmatch_lines(["*not in the group picked with VARAR_GROUP*"])
    results = _results(pytester, "smoke")
    assert results["group"] == "smoke"
    assert [e["status"] for e in results["examples"]] == ["passed", "skipped"]
    assert "failure" not in results["examples"][1]
    # The full run's result is not overwritten.
    assert not (pytester.path / ".varar/features/vault.md.json").exists()


def test_without_a_group_every_example_runs_and_the_factory_sees_none(pytester, monkeypatch):
    monkeypatch.delenv("VARAR_GROUP", raising=False)
    _project(pytester, OATH.replace("The group is smoke.", "The group is none."))
    pytester.runpytest().assert_outcomes(passed=2)
    results = json.loads(
        (pytester.path / ".varar/features/vault.md.json").read_text(encoding="utf-8")
    )
    assert "group" not in results


def test_an_unknown_group_fails_the_run_before_any_example_runs(pytester, monkeypatch):
    _project(pytester)
    monkeypatch.setenv("VARAR_GROUP", "no-such-group")
    result = pytester.runpytest()
    assert result.ret != 0
    result.stderr.fnmatch_lines(
        ["*VARAR_GROUP=no-such-group names no group in varar.config.json (declared: picked, smoke)*"]
    )
    assert not (pytester.path / ".varar").exists()


def test_a_missing_selection_file_fails_the_run(pytester, monkeypatch):
    _project(pytester)
    monkeypatch.setenv("VARAR_GROUP", "picked")
    result = pytester.runpytest()
    assert result.ret != 0
    result.stderr.fnmatch_lines(['*picked.select: the selection file of group "picked" does not exist*'])


def test_a_selection_line_naming_no_discovered_oath_fails_the_run(pytester, monkeypatch):
    _project(pytester)
    (pytester.path / "picked.select").write_text("features/gone.md\n", encoding="utf-8")
    monkeypatch.setenv("VARAR_GROUP", "picked")
    result = pytester.runpytest()
    assert result.ret != 0
    result.stderr.fnmatch_lines(["*picked.select:1: no example is in features/gone.md*"])


def test_a_selection_line_of_an_oath_that_selects_nothing_fails_that_oath(pytester, monkeypatch):
    _project(pytester)
    (pytester.path / "picked.select").write_text(
        "# a comment\nfeatures/vault.md\tno such key\n", encoding="utf-8"
    )
    monkeypatch.setenv("VARAR_GROUP", "picked")
    result = pytester.runpytest()
    # One failing item for the oath; its examples select nothing, so skip.
    result.assert_outcomes(skipped=2, failed=1)
    result.stdout.fnmatch_lines(
        ['*picked.select:2: no example in features/vault.md has the key "no such key"*']
    )
