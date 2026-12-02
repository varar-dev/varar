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
VAR_CONFIG = """\
{"docs": {"include": ["features/**/*.md"], "exclude": []},
 "steps": ["steps/**/*.steps.py"]}
"""
# Steps must be in the same paragraph (single newline, not blank line) so the
# structurer groups them into one example per ## section.
OATH = "# Calc\n\n## adds two\n\nI add 2\nthe total is 2\n\n## adds wrong\n\nI add 2\nthe total is 9\n"


def _write_varar_config(pytester):
    (pytester.path / "varar.config.json").write_text(VAR_CONFIG, encoding="utf-8")


def _write_steps(pytester):
    (pytester.path / "steps").mkdir(exist_ok=True)
    (pytester.path / "steps/calc.steps.py").write_text(STEPS.strip(), encoding="utf-8")


def test_one_item_per_example_pass_and_fail(pytester):
    _write_varar_config(pytester)
    _write_steps(pytester)
    (pytester.path / "features").mkdir()
    (pytester.path / "features/calc.md").write_text(OATH, encoding="utf-8")
    result = pytester.runpytest("-v")
    result.assert_outcomes(passed=1, failed=1)
    result.stdout.fnmatch_lines(["*features/calc.md::adds two*PASSED*"])


def test_k_selection(pytester):
    _write_varar_config(pytester)
    _write_steps(pytester)
    (pytester.path / "features").mkdir()
    (pytester.path / "features/calc.md").write_text(OATH, encoding="utf-8")
    # pytest 9 uses expression syntax; "adds and two" matches items whose
    # keywords include both "adds" and "two" — uniquely identifies "adds two".
    result = pytester.runpytest("-k", "adds and two")
    result.assert_outcomes(passed=1)


def test_duplicate_heading_items_get_unique_node_ids(pytester):
    """Two blank-line-separated paragraphs under the same ## heading must not
    produce colliding pytest node IDs.  First paragraph passes, second fails."""
    # Two paragraphs under the same heading — the structurer emits two examples
    # with identical scope_stack[-1] ("same heading").
    oath = (
        "# Calc\n\n"
        "## same heading\n\n"
        "I add 2\nthe total is 2\n\n"
        "## same heading\n\n"
        "I add 2\nthe total is 9\n"
    )
    _write_varar_config(pytester)
    _write_steps(pytester)
    (pytester.path / "features").mkdir()
    (pytester.path / "features/dup.md").write_text(oath, encoding="utf-8")
    result = pytester.runpytest("-v")
    result.assert_outcomes(passed=1, failed=1)
    # Both sit under the same heading chain, so each is named
    # `heading › first sentence`; the second, still equal, is numbered (ADR 0017).
    result.stdout.fnmatch_lines(["*features/dup.md::same heading › I add 2 the total is 2 PASSED*"])
    result.stdout.fnmatch_lines(["*features/dup.md::same heading › I add 2 the total is 9 FAILED*"])


def test_repeated_examples_are_numbered_into_unique_node_ids(pytester):
    """Two identical examples under one heading are told apart by the core's
    ` (2)` numbering (ADR 0017)."""
    oath = (
        "# Calc\n\n"
        "I add 2\nthe total is 2\n\n"
        "---\n\n"
        "I add 2\nthe total is 2\n"
    )
    _write_varar_config(pytester)
    _write_steps(pytester)
    (pytester.path / "features").mkdir()
    (pytester.path / "features/dup.md").write_text(oath, encoding="utf-8")
    result = pytester.runpytest("-v")
    result.assert_outcomes(passed=2)
    result.stdout.fnmatch_lines(["*features/dup.md::Calc › I add 2 the total is 2 PASSED*"])
    result.stdout.fnmatch_lines(["*features/dup.md::Calc › I add 2 the total is 2 (2) PASSED*"])


def test_non_matching_md_is_ignored(pytester):
    _write_varar_config(pytester)
    (pytester.path / "README.md").write_text("# not an oath\n", encoding="utf-8")
    result = pytester.runpytest()
    result.assert_outcomes()  # nothing collected, no error
