"""Plan diagnostics fail the run through the pytest plugin (ADR 0016)."""

STEPS = '''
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
'''

VAR_CONFIG = """\
{"docs": {"include": ["features/**/*.md"], "exclude": []},
 "steps": ["steps/**/*.steps.py"]}
"""


def _project(pytester, oath: str) -> None:
    (pytester.path / "varar.config.json").write_text(VAR_CONFIG, encoding="utf-8")
    (pytester.path / "steps").mkdir(exist_ok=True)
    (pytester.path / "steps/calc.steps.py").write_text(STEPS.strip(), encoding="utf-8")
    (pytester.path / "features").mkdir(exist_ok=True)
    (pytester.path / "features/calc.md").write_text(oath, encoding="utf-8")


def test_an_ambiguous_step_fails_as_a_located_diagnostic_item(pytester):
    _project(pytester, "# Calc\n\nI have 5 cukes\n")
    result = pytester.runpytest("-v")
    result.assert_outcomes(failed=1)
    result.stdout.fnmatch_lines(
        [
            "*features/calc.md::varar:diagnostic:ambiguous-match FAILED*",
            "features/calc.md:3:1: Ambiguous step: \"I have 5 cukes\"*",
        ]
    )
    assert not (pytester.path / ".varar/features/calc.md.json").exists()


def test_a_dangling_reference_fails_an_oath_with_no_examples(pytester):
    _project(pytester, "# Calc\n\n[Nowhere](./nowhere.md)\n")
    result = pytester.runpytest("-v")
    result.assert_outcomes(failed=1)
    result.stdout.fnmatch_lines(
        [
            "*features/calc.md::varar:diagnostic:reference-not-found FAILED*",
            'features/calc.md:3:1: Reference to "Nowhere" points at*',
        ]
    )


def test_an_oath_without_diagnostics_yields_no_diagnostic_item(pytester):
    _project(pytester, "# Calc\n\nI add 2.\n")
    result = pytester.runpytest("-v")
    result.assert_outcomes(passed=1)
    assert "varar:diagnostic" not in result.stdout.str()


# #220: an example in which every step is a stimulus. A warning by default,
# which a run ignores; `diagnostics` in varar.config.json can make it an error.
def _with_level(pytester, level: str) -> None:
    (pytester.path / "varar.config.json").write_text(
        VAR_CONFIG.rstrip()[:-1] + f', "diagnostics": {{"example-without-sensor": "{level}"}}}}',
        encoding="utf-8",
    )


def test_an_example_without_a_sensor_passes_by_default(pytester):
    _project(pytester, "# Calc\n\nI add 2.\n")
    result = pytester.runpytest("-v")
    result.assert_outcomes(passed=1)
    assert "varar:diagnostic" not in result.stdout.str()


def test_an_example_without_a_sensor_fails_the_run_when_configured_as_an_error(pytester):
    _project(pytester, "# Calc\n\nI add 2.\n")
    _with_level(pytester, "error")
    result = pytester.runpytest("-v")
    result.assert_outcomes(passed=1, failed=1)
    result.stdout.fnmatch_lines(
        [
            "*features/calc.md::varar:diagnostic:example-without-sensor FAILED*",
            "features/calc.md:3:1: This example has no sensor, so it checks nothing but*",
        ]
    )


def test_an_example_without_a_sensor_is_not_reported_when_configured_off_or_warn(pytester):
    _project(pytester, "# Calc\n\nI add 2.\n")
    for level in ("off", "warn"):
        _with_level(pytester, level)
        result = pytester.runpytest("-v")
        result.assert_outcomes(passed=1)
        assert "varar:diagnostic" not in result.stdout.str()
