"""ADR 0021: what a state factory acquired is released when the example ends,
and an error while releasing is reported beside the example's own outcome,
never instead of it — in the test report and in the run result."""
import json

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

@stimulus("I build a house")
def _(state):
    pass

@stimulus("I jam the door")
def _(state):
    state["door"]["jammed"] = True

@stimulus("The roof falls in")
def _(state):
    raise RuntimeError("the roof fell in")
'''

OATH = """\
# Houses

## Fine

I build a house.

## Jammed after a pass

I build a house. I jam the door.

## Jammed after a failure

I jam the door. The roof falls in.
"""


def _project(pytester):
    (pytester.path / "varar.config.json").write_text(VAR_CONFIG, encoding="utf-8")
    (pytester.path / "steps").mkdir()
    (pytester.path / "steps/house.steps.py").write_text(STEPS, encoding="utf-8")
    (pytester.path / "features").mkdir()
    (pytester.path / "features/houses.md").write_text(OATH, encoding="utf-8")


def test_a_release_error_fails_a_passing_example_and_rides_beside_a_failure(pytester):
    _project(pytester)
    result = pytester.runpytest("-v")
    result.assert_outcomes(passed=1, failed=2)
    out = result.stdout.str()
    assert "ReleaseError: releasing the example's state failed: the door jammed" in out
    # The failed example shows its own failure first, then the release error.
    assert "RuntimeError: the roof fell in" in out
    assert "Releasing the example's state also failed:\n  - RuntimeError: the door jammed" in out

    results = json.loads(
        (pytester.path / ".varar/features/houses.md.json").read_text(encoding="utf-8")
    )
    assert results["version"] == 3
    fine, after_pass, after_failure = results["examples"]
    assert fine["status"] == "passed" and "releaseFailures" not in fine
    assert after_pass["status"] == "failed"
    assert "failure" not in after_pass
    assert [(f["line"], f["message"]) for f in after_pass["releaseFailures"]] == [
        (9, "the door jammed")
    ]
    assert after_failure["failure"]["message"] == "the roof fell in"
    assert [(f["line"], f["message"]) for f in after_failure["releaseFailures"]] == [
        (13, "the door jammed")
    ]
