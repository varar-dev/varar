"""Plan diagnostics fail the run through the unittest adapter (ADR 0016)."""
from __future__ import annotations

STEPS = """\
from varar import steps
param, stimulus, sensor = steps(lambda: {"n": 0})
@stimulus("I add {int}")
def _(state, n):
    return {"n": state["n"] + n}
@stimulus("I have {int} cukes")
def _(state, n):
    return state
@stimulus("I have {int} {word}")
def _(state, n, w):
    return state
"""

VAR_CONFIG = """\
{"docs": {"include": ["features/**/*.md"], "exclude": []},
 "steps": ["steps/**/*.steps.py"]}
"""


def _project(harness, oath: str) -> None:
    harness.write("varar.config.json", VAR_CONFIG)
    harness.write("steps/calc.steps.py", STEPS)
    harness.write("features/calc.md", oath)


def _failures(result) -> list[tuple[str, str]]:
    return [(test.shortDescription(), text) for test, text in result.failures]


def test_an_ambiguous_step_fails_as_a_located_diagnostic_method(harness):
    _project(harness, "# Calc\n\nI have 5 cukes\n")
    result, output = harness.generate_and_run()
    assert not result.wasSuccessful()
    assert result.testsRun == 1
    [(name, text)] = _failures(result)
    assert name == "varar:diagnostic:ambiguous-match"
    assert 'AssertionError: features/calc.md:3:1: Ambiguous step: "I have 5 cukes"' in text
    assert "varar:diagnostic:ambiguous-match" in output


def test_a_dangling_reference_fails_an_oath_with_no_examples(harness):
    _project(harness, "# Calc\n\n[Nowhere](./nowhere.md)\n")
    result, _ = harness.generate_and_run()
    assert result.testsRun == 1
    [(name, text)] = _failures(result)
    assert name == "varar:diagnostic:reference-not-found"
    assert 'AssertionError: features/calc.md:3:1: Reference to "Nowhere" points at' in text


def test_an_oath_without_diagnostics_yields_no_diagnostic_method(harness):
    _project(harness, "# Calc\n\nI add 2.\n")
    result, output = harness.generate_and_run()
    assert result.wasSuccessful()
    assert result.testsRun == 1
    assert "varar:diagnostic" not in output


# #220: an example in which every step is a stimulus. A warning by default,
# which a run ignores; `diagnostics` in varar.config.json can make it an error.
def _with_level(harness, level: str) -> None:
    harness.write(
        "varar.config.json",
        VAR_CONFIG.rstrip()[:-1] + f', "diagnostics": {{"example-without-sensor": "{level}"}}}}',
    )


def test_an_example_without_a_sensor_passes_by_default(harness):
    _project(harness, "# Calc\n\nI add 2.\n")
    result, output = harness.generate_and_run()
    assert result.wasSuccessful()
    assert result.testsRun == 1
    assert "varar:diagnostic" not in output


def test_an_example_without_a_sensor_fails_the_run_when_configured_as_an_error(harness):
    _project(harness, "# Calc\n\nI add 2.\n")
    _with_level(harness, "error")
    result, output = harness.generate_and_run()
    assert not result.wasSuccessful()
    assert result.testsRun == 2
    [(name, text)] = _failures(result)
    assert name == "varar:diagnostic:example-without-sensor"
    assert (
        "AssertionError: features/calc.md:3:1: This example has no sensor, "
        "so it checks nothing but that its steps don't throw."
    ) in text


def test_an_example_without_a_sensor_is_not_reported_when_configured_off(harness):
    _project(harness, "# Calc\n\nI add 2.\n")
    _with_level(harness, "off")
    result, output = harness.generate_and_run()
    assert result.wasSuccessful()
    assert "varar:diagnostic" not in output
