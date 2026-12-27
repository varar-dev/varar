from varar_runner.steps import load_steps
from varar_core.reference import empty_workspace
from varar_runner.run import plan_oath, examples_with_runs, RecordingReporter

STEPS = '''
from varar import steps
param, stimulus, sensor = steps(lambda: {"n": 0})
@stimulus("I add {int}")
def _(state, n):
    return {"n": state["n"] + n}
@sensor("the total is {int}")
def _(state, total):
    return state["n"]
'''
SRC_PASS = "# Calc\n\n## adds\n\nI add 2\nthe total is 2\n"
SRC_FAIL = "# Calc\n\n## adds wrong\n\nI add 2\nthe total is 99\n"

def _runs(tmp_path, src):
    (tmp_path / "c.steps.py").write_text(STEPS, encoding="utf-8")
    loaded = load_steps(["**/*.steps.py"], tmp_path)
    plan = plan_oath("c.md", src, loaded.registry, empty_workspace())
    return examples_with_runs(plan, loaded.create_context, RecordingReporter())

def test_passing_example_runs_clean(tmp_path):
    pairs = _runs(tmp_path, SRC_PASS)
    assert len(pairs) == 1
    example, run = pairs[0]
    assert example.name and run() is None     # no raise

def test_failing_example_raises(tmp_path):
    import pytest
    _example, run = _runs(tmp_path, SRC_FAIL)[0]
    with pytest.raises(Exception):
        run()


def test_diagnostic_failures_name_and_locate_each_error_diagnostic(tmp_path):
    from varar_runner.run import diagnostic_failures

    (tmp_path / "c.steps.py").write_text(STEPS, encoding="utf-8")
    loaded = load_steps(["**/*.steps.py"], tmp_path)
    src = "# Calc\n\n[Nowhere](./nowhere.md)\n"
    [f] = diagnostic_failures(plan_oath("docs/c.md", src, loaded.registry, empty_workspace()), "docs/c.md")
    assert f.code == "reference-not-found"
    assert f.name == "varar:diagnostic:reference-not-found"
    assert f.message.startswith('docs/c.md:3:1: Reference to "Nowhere" points at')
    assert f.line == 3


def test_diagnostic_failures_is_empty_for_a_clean_plan(tmp_path):
    from varar_runner.run import diagnostic_failures

    (tmp_path / "c.steps.py").write_text(STEPS, encoding="utf-8")
    loaded = load_steps(["**/*.steps.py"], tmp_path)
    assert diagnostic_failures(plan_oath("c.md", SRC_PASS, loaded.registry, empty_workspace()), "c.md") == ()


def test_plan_oath_passes_the_diagnostic_levels_to_the_planner(tmp_path):
    from varar_runner.run import diagnostic_failures

    (tmp_path / "c.steps.py").write_text(STEPS, encoding="utf-8")
    loaded = load_steps(["**/*.steps.py"], tmp_path)
    src = "# Calc\n\nI add 2\n"

    def failures(levels=None):
        plan = plan_oath("c.md", src, loaded.registry, empty_workspace(), levels)
        return [f.message for f in diagnostic_failures(plan, "c.md")]

    assert failures() == []
    assert failures({"example-without-sensor": "warn"}) == []
    assert failures({"example-without-sensor": "error"}) == [
        "c.md:3:1: This example has no sensor, so it checks nothing but that its steps "
        "don't throw. Write a sensor for the outcome it describes."
    ]
