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
