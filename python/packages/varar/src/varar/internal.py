"""Author-facing API for declaring step state — port of var/src/internal.ts (steps)."""
from __future__ import annotations

import sys
import weakref
from dataclasses import dataclass
from re import Pattern
from typing import Any, Callable, Optional

from varar_core.comparator import Comparator, ComparatorRegistration
from varar_core.registry import ParameterTypeDefinition, Registry, StepDefinition
from varar_core.registry import build_registry as _core_build_registry
from varar_core.release import ExampleScope
from varar_core.step_role import StepKind

from varar.run_context import ExampleRun

# ---------------------------------------------------------------------------
# Module-level mutable builder state (mirrors the module-scope vars in internal.ts)
# ---------------------------------------------------------------------------

_steps: list[dict[str, Any]] = []
# One factory per step-file; keyed by the FACTORY's __code__.co_filename
_context_factories_by_file: dict[str, Callable[..., Any]] = {}
_custom_types: list[dict[str, Any]] = []
_comparators: list[ComparatorRegistration] = []


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------


def steps(
    factory: Optional[Callable[..., Any]] = None,
) -> tuple[
    Callable[..., None],
    Callable[[str], Callable[[Callable], Callable]],
    Callable[[str], Callable[[Callable], Callable]],
]:
    """Register *factory* as the context-state constructor for its step file.

    *factory* is optional: a step file whose steps are pure (nothing to
    arrange, nothing to evolve) calls ``steps()`` bare and its handlers
    receive an empty ``dict`` as state.

    *factory* runs once per example, the first time a step from this file
    runs. It receives the example's ``RunContext`` if it accepts an argument.
    A factory that acquires something is a generator (or async generator)
    that ``yield``s the state, as a pytest fixture does: what follows the
    ``yield`` is the release, run when the example ends, whatever happened
    (ADR 0021). See ``varar.run_context``.

    Returns ``(param, stimulus, sensor)``:

    - ``param(name, regexp, parse=None, format=None)`` declares a custom
      cucumber-expression parameter type. ``parse`` is a varargs function over
      the capture groups (``parse(*groups)``); omitted, the parameter stays the
      matched text. ``format`` is the display-only inverse.
    - ``stimulus`` / ``sensor`` are decorator factories:
      ``@stimulus("expression")`` registers the decorated function as a step.

    Source location is captured from the decorated function's ``__code__``
    attributes (``co_filename`` / ``co_firstlineno``).

    Raises ``RuntimeError`` if called more than once for the same source file
    (keyed by *factory*'s ``co_filename``, or the caller's file when *factory*
    is omitted), mirroring ``internal.ts``.
    """
    if factory is None:
        # No factory code object to key by — use the calling step file itself,
        # which is where an inline factory would have been defined anyway.
        source_file: str = sys._getframe(1).f_code.co_filename
        factory = dict
    else:
        source_file = factory.__code__.co_filename
    if source_file in _context_factories_by_file:
        raise RuntimeError(
            f"steps() called more than once in {source_file}"
        )
    _context_factories_by_file[source_file] = factory

    def param(
        name: str,
        regexp: Any,
        parse: Optional[Callable[..., Any]] = None,
        format: Optional[Callable[[Any], str]] = None,
    ) -> None:
        # Where it was declared — only so a duplicate-name or built-in-name
        # error can point at the declaration(s).
        caller = sys._getframe(1)
        _custom_types.append(
            {
                "name": name,
                "regexp": regexp,
                "parse": parse,
                "format": format,
                "source_file": caller.f_code.co_filename,
                "source_line": caller.f_lineno,
            }
        )

    def _make_decorator(kind: StepKind) -> Callable[[str], Callable[[Callable], Callable]]:
        def decorator_factory(expression: str) -> Callable[[Callable], Callable]:
            def decorator(fn: Callable) -> Callable:
                _steps.append(
                    {
                        "expression": expression,
                        "source_file": fn.__code__.co_filename,
                        "source_line": fn.__code__.co_firstlineno,
                        "handler": fn,
                        "kind": kind,
                    }
                )
                return fn

            return decorator

        return decorator_factory

    return param, _make_decorator("stimulus"), _make_decorator("sensor")


def comparator(media_type: str) -> Callable[[Comparator], Comparator]:
    """Register the decorated function as the project's comparator for
    *media_type* — ``image/png``, or a whole type, ``image/*`` (ADR 0023).

    Varar compares no images itself. When an image follows a sensor in an
    oath, the comparator for the image's media type is called with the image
    the oath points at (an ``ImageReference``: ``target``, ``path``,
    ``media_type``, ``alt``, ``title``) and whatever the sensor returned,
    untouched. It does all the reading, and answers ``None`` when the two are
    the same image, or an ``ImageMismatch`` when they are not. It may be
    ``async def``.

    A media type has one comparator for the whole project; the exact type wins
    over the whole type.
    """

    def decorator(fn: Comparator) -> Comparator:
        _comparators.append(
            ComparatorRegistration(
                media_type=media_type,
                compare=fn,
                source_file=fn.__code__.co_filename,
                source_line=fn.__code__.co_firstlineno,
            )
        )
        return fn

    return decorator


@dataclass(frozen=True, slots=True)
class StateContexts:
    """The two context ports the core's ``execute_plan`` calls (ADR 0021):
    create a step file's state for one example, and release what its factory
    acquired once the example ends. ``scope`` tells one example's run from
    another's."""

    create_context: Callable[..., Any]
    release_context: Callable[[str, Any, Any, ExampleScope], Any]


def context_factory(group: str | None = None) -> StateContexts:
    """Return the ``create_context`` / ``release_context`` ports over the
    registered factories. A step file without one gets ``{}``. ``group`` is the
    group picked for the run (ADR 0020); every factory receives it on its run
    context.

    Mirrors ``contextFactory()`` in ``internal.ts``.
    """
    # Snapshot at call time (mirrors TS semantics where the map is closed over)
    factories = dict(_context_factories_by_file)
    runs: weakref.WeakKeyDictionary[ExampleScope, dict[str, ExampleRun]] = (
        weakref.WeakKeyDictionary()
    )

    def create_context(step_file: str, scope: ExampleScope | None = None) -> Any:
        f = factories.get(step_file)
        if f is None:
            return {}
        run = ExampleRun(step_file, group)
        if scope is not None:
            runs.setdefault(scope, {})[step_file] = run
        return run.create(f)

    def release_context(
        step_file: str, _state: Any, failure: Any, scope: ExampleScope
    ) -> Any:
        by_file = runs.get(scope)
        run = by_file.pop(step_file, None) if by_file is not None else None
        return run.release(failure) if run is not None else []

    return StateContexts(create_context=create_context, release_context=release_context)


def build_registry() -> Registry:
    """Build and return a ``Registry`` from the accumulated steps and custom types.

    Mirrors ``buildRegistry()`` in ``internal.ts``: custom parameter types are
    registered first, then steps are compiled in registration order — so a
    step may name a type declared after it, in its own file or in one loaded
    later. Parameter types live in ONE registry for the whole project.

    This only hands the collected declarations to the pure core's
    ``build_registry``, which raises ``ValueError`` for author-wiring errors
    (worded as ``conformance/registry`` pins): a parameter type declared twice
    or under a built-in's name, a duplicate step expression, and a step naming
    a parameter type nobody declares.
    """
    return _core_build_registry(
        [
            ParameterTypeDefinition(
                name=t["name"],
                regexp=t["regexp"],
                parse=t.get("parse"),
                format=t.get("format"),
                source_file=t["source_file"],
                source_line=t["source_line"],
            )
            for t in _custom_types
        ],
        [
            StepDefinition(
                expression=e["expression"],
                expression_source_file=e["source_file"],
                expression_source_line=e["source_line"],
                handler=e["handler"],
                kind=e["kind"],
            )
            for e in _steps
        ],
        list(_comparators),
    )


def _reset_builder() -> None:
    """Clear all accumulated state.  Use in tests between isolated scenarios."""
    global _steps, _custom_types, _comparators
    _steps = []
    _context_factories_by_file.clear()
    _custom_types = []
    _comparators = []


def _custom_parameter_types() -> list[dict[str, str]]:
    """Conformance-harness accessor: the custom parameter types accumulated by
    ``param`` since the last ``_reset_builder``, projected to the
    ``{"name", "regexp"}`` wire shape ``to_registry_artifact`` serializes.

    ``regexp`` is the bare pattern source (``re.Pattern.pattern`` or the string
    as authored — no flags/delimiters), the cross-port convention every
    language's registry golden uses. Internal-only, mirrors the TS
    ``_customParameterTypes``.
    """
    out: list[dict[str, str]] = []
    for t in _custom_types:
        rx = t["regexp"]
        if isinstance(rx, Pattern):
            rx = rx.pattern
        elif not isinstance(rx, str):
            raise TypeError(
                f"parameter type {t['name']!r}: regexp lists are not supported by the "
                "conformance projection yet"
            )
        out.append({"name": t["name"], "regexp": rx})
    return out
