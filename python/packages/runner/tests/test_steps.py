import pytest

from varar_runner.steps import load_steps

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

def test_load_steps_builds_registry_and_context(tmp_path):
    (tmp_path / "calc.steps.py").write_text(STEPS, encoding="utf-8")
    loaded = load_steps(["**/*.steps.py"], tmp_path)
    exprs = [s.expression for s in loaded.registry.steps]
    assert "I add {int}" in exprs and "the total is {int}" in exprs
    # context factory yields the stepfile's fresh state
    ctx = loaded.create_context(str(tmp_path / "calc.steps.py"))
    assert ctx == {"n": 0}

def test_load_steps_resets_between_calls(tmp_path):
    (tmp_path / "a.steps.py").write_text(STEPS, encoding="utf-8")
    load_steps(["**/*.steps.py"], tmp_path)
    loaded2 = load_steps(["**/*.steps.py"], tmp_path)
    assert len(loaded2.registry.steps) == 2  # not 4 — reset cleared the first load


# Parameter types live in one registry for the whole project (conformance
# bundle 29-shared-parameter-type): a type declared in any step file is usable
# by name in every other, whatever order the files load in.
USES_AIRPORT = '''
from varar import steps
_param, stimulus, _sensor = steps(lambda: {})
@stimulus("I fly to {airport}")
def _(state, dest):
    return {"dest": dest}
'''

DECLARES_AIRPORT = '''
from varar import steps
param, _stimulus, _sensor = steps(lambda: {})
param("airport", "[A-Z]{3}", parse=lambda code: code.lower())
'''


def test_parameter_type_declared_in_a_later_file_is_usable_in_an_earlier_one(tmp_path):
    # Files load in sorted order: a.steps.py (the user) before b.steps.py (the declarer).
    (tmp_path / "a.steps.py").write_text(USES_AIRPORT, encoding="utf-8")
    (tmp_path / "b.steps.py").write_text(DECLARES_AIRPORT, encoding="utf-8")
    loaded = load_steps(["**/*.steps.py"], tmp_path)
    (step,) = loaded.registry.steps
    assert step.expression == "I fly to {airport}"
    match = step.compiled.match("I fly to OSL")
    assert match is not None
    # The parse function declared in b.steps.py runs for the step in a.steps.py.
    assert [arg.value for arg in match] == ["osl"]


def test_parameter_type_declared_in_two_files_names_both_declarations(tmp_path):
    a, b = tmp_path / "a.steps.py", tmp_path / "b.steps.py"
    a.write_text(DECLARES_AIRPORT, encoding="utf-8")
    b.write_text(DECLARES_AIRPORT, encoding="utf-8")
    with pytest.raises(ValueError) as raised:
        load_steps(["**/*.steps.py"], tmp_path)
    # param(...) is on line 4 of the fixture (it opens with a blank line).
    assert str(raised.value) == (
        f"duplicate parameter type {{airport}} at {a}:4 and {b}:4: "
        "a parameter type is declared once for the whole project"
    )


def test_parameter_type_declared_twice_in_one_file_names_both_declarations(tmp_path):
    a = tmp_path / "a.steps.py"
    a.write_text(DECLARES_AIRPORT + 'param("airport", "[a-z]{3}")\n', encoding="utf-8")
    with pytest.raises(ValueError) as raised:
        load_steps(["**/*.steps.py"], tmp_path)
    assert str(raised.value) == (
        f"duplicate parameter type {{airport}} at {a}:4 and {a}:5: "
        "a parameter type is declared once for the whole project"
    )


@pytest.mark.parametrize("builtin", ["int", "float", "word", "string", "emph", "double", "bigdecimal"])
def test_parameter_type_under_a_builtin_name_is_an_error(tmp_path, builtin):
    a = tmp_path / "a.steps.py"
    a.write_text(DECLARES_AIRPORT.replace("airport", builtin), encoding="utf-8")
    with pytest.raises(ValueError) as raised:
        load_steps(["**/*.steps.py"], tmp_path)
    assert str(raised.value) == (
        f"parameter type {{{builtin}}} at {a}:4 redeclares a built-in parameter type"
    )


def test_step_naming_an_undeclared_parameter_type_names_type_step_and_location(tmp_path):
    a = tmp_path / "a.steps.py"
    a.write_text(USES_AIRPORT, encoding="utf-8")
    with pytest.raises(ValueError) as raised:
        load_steps(["**/*.steps.py"], tmp_path)
    # The step's location is its handler's first line: the decorator, line 4.
    assert str(raised.value) == (
        f'Undefined parameter type {{airport}} in step "I fly to {{airport}}" at {a}:4'
        ": no step file declares it"
    )
