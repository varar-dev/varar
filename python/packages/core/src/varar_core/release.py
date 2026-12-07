"""release.py — port of typescript/packages/core/src/release.ts.

Errors raised while releasing an example's state (ADR 0021). A release error is
reported IN ADDITION to what happened in the example, never instead of it:

- the example failed: its failure is raised as before, carrying the release
  errors beside it (``attach_release_failures`` / ``read_release_failures``);
- the example passed: a ``ReleaseError`` is raised, holding every release
  error. It has no step and no source span — the example's steps all passed.

``ReleaseError`` is an ``ExceptionGroup``: Python's own way of raising more
than one error at once, so a test framework shows every one of them.
"""
from __future__ import annotations

from typing import Sequence


class ExampleScope:
    """Identifies one run of one example to the context ports.

    Opaque: the core never reads it, and a shell uses it only as a key (it is
    hashable by identity and weak-referenceable).
    """

    __slots__ = ("__weakref__",)


def message_of(error: object) -> str:
    """The message an error reports: ``str(error)``, as a run result has it."""
    return str(error)


def _summary(errors: Sequence[BaseException]) -> str:
    if len(errors) == 1:
        return f"releasing the example's state failed: {message_of(errors[0])}"
    lines = "\n".join(f"  - {message_of(e)}" for e in errors)
    return f"releasing the example's state failed {len(errors)} times:\n{lines}"


class ReleaseError(ExceptionGroup):
    """What a passing example raises when releasing its state failed."""

    def __new__(cls, errors: Sequence[Exception]) -> "ReleaseError":
        return super().__new__(cls, _summary(errors), list(errors))

    def __init__(self, errors: Sequence[Exception]) -> None:
        super().__init__(_summary(errors), list(errors))

    def derive(self, excs: Sequence[Exception]) -> "ReleaseError":  # type: ignore[override]
        return ReleaseError(excs)

    @property
    def errors(self) -> tuple[Exception, ...]:
        return tuple(self.exceptions)


def is_release_error(error: object) -> bool:
    return isinstance(error, ReleaseError)


# Travels on the example's own failure, like the failure anchor: an attribute,
# so the error prints as it did.
_RELEASE_FAILURES_ATTR = "__varar_release_failures__"


def attach_release_failures(error: object, errors: Sequence[BaseException]) -> None:
    """Record on the example's failure the errors its release raised."""
    try:
        setattr(error, _RELEASE_FAILURES_ATTR, tuple(errors))
    except (AttributeError, TypeError):
        pass


def read_release_failures(error: object) -> tuple[BaseException, ...]:
    """The release errors an example reported: those riding on its failure, or
    the ones a ``ReleaseError`` holds when the example itself passed. Empty when
    release raised nothing."""
    if isinstance(error, ReleaseError):
        return error.errors
    found = getattr(error, _RELEASE_FAILURES_ATTR, None)
    return found if isinstance(found, tuple) else ()


def as_exception(error: object) -> Exception:
    """A release may report anything; what is reported is an exception."""
    return error if isinstance(error, Exception) else RuntimeError(str(error))
