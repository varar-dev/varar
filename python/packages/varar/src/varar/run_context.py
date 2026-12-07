"""What a state factory receives, and how what it acquired is released (ADR 0021).

A factory that acquires something — a server, a browser page, a database
connection — is written as a generator, the way a pytest fixture is: it
``yield``s the state, and what follows the ``yield`` is the release. One
factory acquires several things with ordinary ``with`` blocks around the
``yield``::

    def library(run):
        with open_server() as server, open_page(server) as page:
            yield {"server": server, "page": page}

When the example ends, whatever happened, Varar resumes the generator to its
end, so the ``with`` blocks exit, last entered first. Release is registered
when the resource is acquired, so it does not depend on what later stimuli
make of the state. An ``async def`` generator works the same way. A plain
(non-generator) factory acquires nothing and has nothing to release.

The factory receives the example's :class:`RunContext` if it accepts an
argument. Its ``failure`` is what failed the example, set before release runs,
so a release can capture evidence (a screenshot, a server log). Its ``group``
is the group the run picked with ``VARAR_GROUP`` (ADR 0020), or None.
"""
from __future__ import annotations

import inspect
from collections.abc import AsyncGenerator, Awaitable, Callable, Generator
from typing import Any


class RunContext:
    """The run context of one example, as one step file's factory sees it."""

    __slots__ = ("_failure", "_group")

    def __init__(self, group: str | None = None) -> None:
        self._failure: BaseException | None = None
        self._group = group

    @property
    def group(self) -> str | None:
        """The group picked for this run with ``VARAR_GROUP`` (ADR 0020), or
        None when none was: every example runs. One switch can then drive both
        which examples run and which driver the state is assembled from."""
        return self._group

    @property
    def failure(self) -> BaseException | None:
        """What failed the example — the raised error, or the mismatch error for
        a sensor. None while the example runs and when it passed; set before
        any release runs. Read-only: looking cannot change the verdict."""
        return self._failure


def accepts_run_context(factory: Callable[..., Any]) -> bool:
    """Whether *factory* takes an argument, so is handed the run context. A
    zero-argument factory (the form that predates the run context) is called
    with none."""
    try:
        params = inspect.signature(factory).parameters.values()
    except (TypeError, ValueError):
        return False  # a builtin such as ``dict``
    return any(
        p.kind
        in (
            inspect.Parameter.POSITIONAL_ONLY,
            inspect.Parameter.POSITIONAL_OR_KEYWORD,
            inspect.Parameter.VAR_POSITIONAL,
        )
        for p in params
    )


class ExampleRun:
    """The shell's side of one example's run context for one step file: calls
    the factory, and later resumes it to release what it acquired."""

    def __init__(self, label: str, group: str | None = None) -> None:
        self.context = RunContext(group)
        self._label = label
        self._generator: Generator[Any, None, None] | None = None
        self._async_generator: AsyncGenerator[Any, None] | None = None

    def create(self, factory: Callable[..., Any]) -> Any:
        """Call *factory* and return the state — or, for an async factory, an
        awaitable resolving to it. A generator factory is run up to its
        ``yield``; if it raises before yielding, its ``with`` blocks have
        already released what it acquired."""
        args = (self.context,) if accepts_run_context(factory) else ()
        made = factory(*args)
        if inspect.isgenerator(made):
            try:
                state = next(made)
            except StopIteration:
                raise RuntimeError(
                    f"the state factory of {self._label} returned without yielding the state"
                ) from None
            self._generator = made
            return state
        if inspect.isasyncgen(made):
            # __anext__() is called HERE, outside any event loop, so no loop
            # adopts the generator: the executor runs each async call in its
            # own asyncio.run(), whose shutdown would otherwise close the
            # generator — releasing the state — as soon as the factory returned.
            first = made.__anext__()
            return self._first_async(made, first)
        return made

    async def _first_async(self, agen: AsyncGenerator[Any, None], first: Awaitable[Any]) -> Any:
        try:
            state = await first
        except StopAsyncIteration:
            raise RuntimeError(
                f"the state factory of {self._label} returned without yielding the state"
            ) from None
        self._async_generator = agen
        return state

    def release(self, failure: BaseException | None) -> Any:
        """Resume the factory past its ``yield``, with ``failure`` on the run
        context. Returns the errors that raised (or, for an async factory, an
        awaitable resolving to them): every one of them, last raised last."""
        self.context._failure = failure
        gen, self._generator = self._generator, None
        if gen is not None:
            return self._finish(gen, failure)
        agen, self._async_generator = self._async_generator, None
        if agen is not None:
            resumed = agen.__anext__()  # outside any loop, as in create()
            return self._finish_async(agen, resumed, failure)
        return []

    def _finish(self, gen: Generator[Any, None, None], failure: BaseException | None) -> list[Exception]:
        try:
            next(gen)
        except StopIteration:
            return []
        except Exception as err:
            return release_errors(err, failure)
        return self._yielded_twice(gen.close)

    async def _finish_async(
        self,
        agen: AsyncGenerator[Any, None],
        resumed: Awaitable[Any],
        failure: BaseException | None,
    ) -> list[Exception]:
        try:
            await resumed
        except StopAsyncIteration:
            return []
        except Exception as err:
            return release_errors(err, failure)
        errors = self._yielded_twice(lambda: None)
        try:
            await agen.aclose()
        except Exception as err:
            errors.extend(release_errors(err, failure))
        return errors

    def _yielded_twice(self, close: Callable[[], None]) -> list[Exception]:
        errors: list[Exception] = [
            RuntimeError(
                f"the state factory of {self._label} yielded more than once:"
                " it must yield the state once, and release after the yield"
            )
        ]
        try:
            close()
        except Exception as err:
            errors.append(err)
        return errors


def release_errors(error: Exception, failure: BaseException | None) -> list[Exception]:
    """Every error a release raised, in the order they were raised.

    Nested ``with`` blocks all exit even when one raises, but only the last
    error leaves the generator: each earlier one is its ``__context__``, as in
    the "During handling of the above exception, another exception occurred"
    traceback. Each is a release that failed, so each is reported. The chain
    stops where an author said ``raise … from …`` (which suppresses the
    context) and at the example's own failure.
    """
    chain: list[Exception] = []
    current: BaseException | None = error
    while (
        isinstance(current, Exception)
        and current is not failure
        and all(current is not seen for seen in chain)
    ):
        chain.append(current)
        if current.__suppress_context__:
            break
        current = current.__context__
    chain.reverse()
    return chain
