"""ADR 0021: the core calls release_context once per created state, after the
last step, whatever happened, step files last created first.

Port of typescript/packages/core/tests/execute-release.test.ts.
"""
from __future__ import annotations

from typing import Any, Callable

from varar_core.execute import CollectPorts, collect_examples
from varar_core.failure import to_example_failures
from varar_core.parse import parse
from varar_core.plan import plan
from varar_core.reference import empty_workspace
from varar_core.registry import Registry, add_step, create_registry
from varar_core.release import ExampleScope, ReleaseError, is_release_error, read_release_failures


def _step(r: Registry, expression: str, file: str, handler: Callable[..., Any]) -> Registry:
    return add_step(
        r,
        expression=expression,
        expression_source_file=file,
        expression_source_line=1,
        kind="stimulus",
        handler=handler,
    )


class _Reporter:
    def diagnostic(self, _d: Any) -> None:
        pass


def _run_one(source: str, registry: Registry, **ports: Any) -> BaseException | None:
    p = plan(parse("x.md", source), registry, empty_workspace())
    [example] = collect_examples(p, CollectPorts(reporter=_Reporter(), **ports))
    try:
        example.run()
    except Exception as e:
        return e
    return None


class _Recorder:
    def __init__(self, errors: dict[str, Exception] | None = None) -> None:
        self.calls: list[tuple[str, Any, Any]] = []
        self.scopes: list[ExampleScope] = []
        self._errors = errors or {}

    def release_context(self, file: str, state: Any, failure: Any, scope: ExampleScope) -> list:
        self.calls.append((file, state, failure))
        self.scopes.append(scope)
        e = self._errors.get(file)
        return [] if e is None else [e]


def _boom(*_: Any) -> None:
    raise RuntimeError("boom")


def test_a_passing_example_releases_each_created_state_last_created_first() -> None:
    r = _step(_step(create_registry(), "a", "a.py", lambda _s: None), "b", "b.py", lambda _s: None)
    rec = _Recorder()
    err = _run_one(
        "# X\n\na. b.\n",
        r,
        create_context=lambda file, _scope: {"file": file},
        release_context=rec.release_context,
    )
    assert err is None
    assert rec.calls == [
        ("b.py", {"file": "b.py"}, None),
        ("a.py", {"file": "a.py"}, None),
    ]


def test_create_and_release_of_one_example_share_its_scope() -> None:
    r = _step(create_registry(), "a", "a.py", lambda _s: None)
    created: list[ExampleScope] = []
    rec = _Recorder()

    def create(_file: str, scope: ExampleScope) -> dict:
        created.append(scope)
        return {}

    _run_one("# X\n\na.\n", r, create_context=create, release_context=rec.release_context)
    assert len(created) == 1
    assert rec.scopes == created
    assert isinstance(created[0], ExampleScope)


def test_a_step_file_whose_steps_did_not_run_is_never_created_so_never_released() -> None:
    r = _step(_step(create_registry(), "a", "a.py", _boom), "b", "b.py", lambda _s: None)
    rec = _Recorder()
    _run_one("# X\n\na. b.\n", r, release_context=rec.release_context)
    assert [c[0] for c in rec.calls] == ["a.py"]


def test_release_sees_the_failure_and_receives_the_state_the_last_stimulus_returned() -> None:
    r = _step(_step(create_registry(), "replace", "a.py", lambda _s: {"n": 2}), "fail", "a.py", _boom)
    rec = _Recorder()
    err = _run_one(
        "# X\n\nreplace. fail.\n",
        r,
        create_context=lambda *_: {"n": 1},
        release_context=rec.release_context,
    )
    assert str(err) == "boom"
    assert rec.calls == [("a.py", {"n": 2}, err)]


def test_a_factory_that_raises_fails_its_step_and_its_step_file_is_still_released() -> None:
    r = _step(create_registry(), "a", "a.py", lambda _s: None)
    rec = _Recorder()

    def create(*_: Any) -> Any:
        raise RuntimeError("factory failed")

    observed: list[Any] = []

    class _Observer:
        def step(self, o: Any) -> None:
            observed.append(o)

    err = _run_one(
        "# X\n\na.\n",
        r,
        create_context=create,
        release_context=rec.release_context,
        observer=_Observer(),
    )
    assert str(err) == "factory failed"
    assert rec.calls == [("a.py", None, err)]
    assert [o.outcome for o in observed] == ["fail"]


def test_an_example_whose_expected_failure_happened_passed_so_release_sees_no_failure() -> None:
    r = _step(create_registry(), "fail", "a.py", _boom)
    rec = _Recorder()
    err = _run_one("# X\n\nfail.\n\n```error\nboom\n```\n", r, release_context=rec.release_context)
    assert err is None
    assert rec.calls == [("a.py", {}, None)]


def test_a_release_error_fails_a_passing_example_with_a_release_error_holding_every_error() -> None:
    r = _step(_step(create_registry(), "a", "a.py", lambda _s: None), "b", "b.py", lambda _s: None)
    a = RuntimeError("a jammed")
    b = RuntimeError("b jammed")
    err = _run_one(
        "# X\n\na. b.\n", r, release_context=_Recorder({"a.py": a, "b.py": b}).release_context
    )
    assert is_release_error(err)
    assert isinstance(err, ExceptionGroup)
    assert read_release_failures(err) == (b, a)
    assert "b jammed" in str(err.message)  # type: ignore[union-attr]
    assert "a jammed" in str(err.message)  # type: ignore[union-attr]
    # Its run result has release failures but no failure of its own.
    failure, released = to_example_failures(err, "x.md", 3)
    assert failure is None
    assert [(f.line, f.message) for f in released] == [(3, "b jammed"), (3, "a jammed")]


def test_a_release_error_rides_beside_a_failed_examples_own_failure_never_replacing_it() -> None:
    r = _step(create_registry(), "fail", "a.py", _boom)
    jam = RuntimeError("jammed")

    def release(*_: Any) -> list:
        raise jam

    err = _run_one("# X\n\nfail.\n", r, release_context=release)
    assert str(err) == "boom"
    assert read_release_failures(err) == (jam,)
    failure, released = to_example_failures(err, "x.md", 3)
    assert failure is not None and failure.message == "boom"
    assert [f.message for f in released] == ["jammed"]


def test_one_failing_release_does_not_stop_the_others() -> None:
    r = _step(_step(create_registry(), "a", "a.py", lambda _s: None), "b", "b.py", lambda _s: None)
    released: list[str] = []

    def release(file: str, *_: Any) -> list:
        released.append(file)
        raise RuntimeError(f"{file} jammed")

    err = _run_one("# X\n\na. b.\n", r, release_context=release)
    assert released == ["b.py", "a.py"]
    assert [str(e) for e in read_release_failures(err)] == ["b.py jammed", "a.py jammed"]


def test_an_async_release_is_awaited() -> None:
    r = _step(create_registry(), "a", "a.py", lambda _s: None)

    async def release(*_: Any) -> list:
        return [RuntimeError("async jam")]

    err = _run_one("# X\n\na.\n", r, release_context=release)
    assert isinstance(err, ReleaseError)
    assert [str(e) for e in err.errors] == ["async jam"]


def test_a_reported_non_exception_becomes_an_exception() -> None:
    r = _step(create_registry(), "a", "a.py", lambda _s: None)
    err = _run_one("# X\n\na.\n", r, release_context=lambda *_: ["not an exception"])
    assert [str(e) for e in read_release_failures(err)] == ["not an exception"]


def test_an_unexpected_pass_is_the_failure_release_sees() -> None:
    r = _step(create_registry(), "ok", "a.py", lambda _s: None)
    rec = _Recorder()
    err = _run_one("# X\n\nok.\n\n```error\nboom\n```\n", r, release_context=rec.release_context)
    assert err is not None
    assert rec.calls[0][2] is err
