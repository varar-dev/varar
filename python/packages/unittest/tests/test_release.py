"""ADR 0021: an error while releasing an example's state is reported beside
the example's own outcome, never instead of it."""
from __future__ import annotations

VAR_CONFIG = """\
{"docs": {"include": ["features/**/*.md"], "exclude": []},
 "steps": ["steps/**/*.steps.py"]}
"""

STEPS = '''
from varar import steps

def house(run):
    door = {"jammed": False}
    yield {"door": door}
    if door["jammed"]:
        raise RuntimeError("the door jammed")

param, stimulus, sensor = steps(house)

@stimulus("I jam the door")
def _(state):
    state["door"]["jammed"] = True

@stimulus("The roof falls in")
def _(state):
    raise RuntimeError("the roof fell in")

@sensor("The house has {int} doors")
def _(state, n):
    return 2
'''


def _run(harness, oath: str):
    harness.write("varar.config.json", VAR_CONFIG)
    harness.write("steps/house.steps.py", STEPS)
    harness.write("features/oath.md", oath)
    return harness.generate_and_run()


def test_a_release_error_fails_a_passing_example(harness):
    result, _output = _run(harness, "# House\n\nI jam the door.\n")
    assert len(result.errors) == 1
    (_test, message) = result.errors[0]
    assert "ReleaseError" in message
    assert "the door jammed" in message


def test_a_release_error_is_raised_beside_a_step_error_in_one_group(harness):
    result, _output = _run(harness, "# House\n\nI jam the door. The roof falls in.\n")
    assert len(result.errors) == 1
    (_test, message) = result.errors[0]
    assert "ExceptionGroup" in message
    assert message.index("the roof fell in") < message.index("the door jammed")


def test_a_release_error_is_appended_to_a_mismatch_failure(harness):
    result, _output = _run(harness, "# House\n\nI jam the door. The house has 1 doors.\n")
    assert len(result.failures) == 1
    assert not result.errors
    (_test, message) = result.failures[0]
    assert "Releasing the example's state also failed:\n  - RuntimeError: the door jammed" in message
