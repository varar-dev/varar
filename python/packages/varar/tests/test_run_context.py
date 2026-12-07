"""ADR 0021: a factory that yields its state has what follows the yield run
when the example ends, and sees what failed the example on the run context.

Port of typescript/packages/varar/tests/run-context.test.ts, in Python's own
mechanism: a generator factory, as a pytest fixture.
"""
from __future__ import annotations

import asyncio
from contextlib import contextmanager
from typing import Any

import pytest

from varar import RunContext, steps
from varar.registry import _reset_builder, context_factory
from varar_core.release import ExampleScope


@pytest.fixture(autouse=True)
def _fresh_builder():
    _reset_builder()
    yield
    _reset_builder()


def _create(factory: Any) -> tuple[Any, Any, ExampleScope, str]:
    """Register *factory*, create its state for one example; return
    (state, contexts, scope, step_file)."""
    steps(factory)
    file = factory.__code__.co_filename
    contexts = context_factory()
    scope = ExampleScope()
    state = contexts.create_context(file, scope)
    if asyncio.iscoroutine(state):
        state = asyncio.run(state)
    return state, contexts, scope, file


def _release(contexts: Any, file: str, scope: ExampleScope, failure: Any = None) -> list:
    errors = contexts.release_context(file, None, failure, scope)
    if asyncio.iscoroutine(errors):
        errors = asyncio.run(errors)
    return list(errors)


def test_what_follows_the_yield_runs_at_release_not_before() -> None:
    log: list[str] = []

    def factory():
        log.append("acquire")
        yield {"n": 1}
        log.append("release")

    state, contexts, scope, file = _create(factory)
    assert state == {"n": 1}
    assert log == ["acquire"]
    assert _release(contexts, file, scope) == []
    assert log == ["acquire", "release"]


def test_with_blocks_around_the_yield_exit_last_entered_first() -> None:
    log: list[str] = []

    @contextmanager
    def resource(name: str):
        log.append(f"open {name}")
        yield name
        log.append(f"close {name}")

    def factory():
        with resource("server") as server, resource("page") as page:
            yield {"server": server, "page": page}

    _state, contexts, scope, file = _create(factory)
    _release(contexts, file, scope)
    assert log == ["open server", "open page", "close page", "close server"]


def test_the_factory_receives_the_run_context_and_release_sees_the_failure() -> None:
    seen: list[Any] = []

    def factory(run: RunContext):
        seen.append(run.failure)
        yield {}
        seen.append(run.failure)

    _state, contexts, scope, file = _create(factory)
    boom = RuntimeError("boom")
    _release(contexts, file, scope, boom)
    assert seen == [None, boom]


def test_the_run_context_failure_is_read_only() -> None:
    run = RunContext()
    with pytest.raises(AttributeError):
        run.failure = RuntimeError("no")  # type: ignore[misc]


def test_a_plain_factory_keeps_working_with_or_without_an_argument() -> None:
    state, contexts, scope, file = _create(lambda: {"plain": True})
    assert state == {"plain": True}
    assert _release(contexts, file, scope) == []

    _reset_builder()
    got: list[Any] = []

    def factory(run):
        got.append(run)
        return {"n": 0}

    state, contexts, scope, file = _create(factory)
    assert state == {"n": 0}
    assert isinstance(got[0], RunContext)


def test_every_release_error_is_reported_in_the_order_raised() -> None:
    class Jam:
        def __init__(self, name: str) -> None:
            self.name = name

        def __enter__(self):
            return self

        def __exit__(self, *_):
            raise RuntimeError(f"the {self.name} jammed")

    def factory():
        with Jam("door"), Jam("window"):
            yield {}

    _state, contexts, scope, file = _create(factory)
    errors = _release(contexts, file, scope)
    assert [str(e) for e in errors] == ["the window jammed", "the door jammed"]


def test_a_release_error_raised_from_another_is_one_error() -> None:
    def factory():
        yield {}
        try:
            raise OSError("socket closed")
        except OSError as err:
            raise RuntimeError("the server did not stop") from err

    _state, contexts, scope, file = _create(factory)
    errors = _release(contexts, file, scope)
    assert [str(e) for e in errors] == ["the server did not stop"]


def test_a_factory_that_raises_before_yielding_has_released_what_its_with_blocks_held() -> None:
    log: list[str] = []

    @contextmanager
    def door():
        log.append("open")
        try:
            yield
        finally:
            log.append("close")

    def factory():
        with door():
            raise RuntimeError("fell down")
        yield {}  # pragma: no cover

    steps(factory)
    contexts = context_factory()
    scope = ExampleScope()
    with pytest.raises(RuntimeError, match="fell down"):
        contexts.create_context(factory.__code__.co_filename, scope)
    assert log == ["open", "close"]
    assert _release(contexts, factory.__code__.co_filename, scope) == []


def test_a_generator_that_never_yields_fails_with_a_clear_error() -> None:
    def factory():
        return
        yield  # pragma: no cover

    steps(factory)
    with pytest.raises(RuntimeError, match="returned without yielding the state"):
        context_factory().create_context(factory.__code__.co_filename, ExampleScope())


def test_a_factory_that_yields_twice_is_a_release_failure_and_is_closed() -> None:
    log: list[str] = []

    def factory():
        try:
            yield {}
            yield {}
        finally:
            log.append("closed")

    _state, contexts, scope, file = _create(factory)
    errors = _release(contexts, file, scope)
    assert len(errors) == 1
    assert "yielded more than once" in str(errors[0])
    assert log == ["closed"]


def test_an_async_generator_factory_is_released_after_its_example_not_before() -> None:
    log: list[str] = []

    async def factory(run: RunContext):
        log.append("acquire")
        await asyncio.sleep(0)
        yield {"n": 1}
        log.append(f"release, seeing: {run.failure}")

    state, contexts, scope, file = _create(factory)
    assert state == {"n": 1}
    # The asyncio.run that created the state has ended without closing it.
    assert log == ["acquire"]
    assert _release(contexts, file, scope, RuntimeError("boom")) == []
    assert log == ["acquire", "release, seeing: boom"]


def test_an_async_generator_release_error_is_reported() -> None:
    async def factory():
        yield {}
        raise RuntimeError("the page did not close")

    _state, contexts, scope, file = _create(factory)
    errors = _release(contexts, file, scope)
    assert [str(e) for e in errors] == ["the page did not close"]


def test_an_async_generator_that_yields_twice_is_a_release_failure() -> None:
    async def factory():
        yield {}
        yield {}

    _state, contexts, scope, file = _create(factory)
    errors = _release(contexts, file, scope)
    assert "yielded more than once" in str(errors[0])


def test_an_async_generator_that_never_yields_fails_with_a_clear_error() -> None:
    async def factory():
        return
        yield  # pragma: no cover

    steps(factory)
    created = context_factory().create_context(factory.__code__.co_filename, ExampleScope())
    with pytest.raises(RuntimeError, match="returned without yielding the state"):
        asyncio.run(created)


def test_each_example_releases_only_its_own_state() -> None:
    made: list[int] = []
    released: list[int] = []

    def factory():
        n = len(made) + 1
        made.append(n)
        yield {"n": n}
        released.append(n)

    steps(factory)
    file = factory.__code__.co_filename
    contexts = context_factory()
    first, second = ExampleScope(), ExampleScope()
    contexts.create_context(file, first)
    contexts.create_context(file, second)
    _release(contexts, file, second)
    assert released == [2]
    _release(contexts, file, first)
    assert released == [2, 1]
    # Released once: a second release has nothing left.
    assert _release(contexts, file, first) == []
    assert released == [2, 1]


def test_the_factory_sees_the_picked_group_and_none_when_no_group_was_picked() -> None:
    seen: list[Any] = []

    def factory(run):
        seen.append(run.group)
        return {}

    steps(factory)
    file = factory.__code__.co_filename
    context_factory("browser").create_context(file, ExampleScope())
    context_factory().create_context(file, ExampleScope())
    assert seen == ["browser", None]


def test_the_run_context_group_is_read_only() -> None:
    with pytest.raises(AttributeError):
        RunContext("browser").group = "other"  # type: ignore[misc]
