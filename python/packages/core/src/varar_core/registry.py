"""Registry for step definitions — port of typescript/packages/core/src/registry.ts."""
from __future__ import annotations

import re
from dataclasses import dataclass, field, replace
from re import Pattern
from typing import Any, Callable, Mapping, Optional, Sequence, Union

from cucumber_expressions.errors import UndefinedParameterTypeError
from cucumber_expressions.expression import CucumberExpression
from cucumber_expressions.parameter_type import ParameterType
from cucumber_expressions.parameter_type_registry import ParameterTypeRegistry

from varar_core.cell_diff import render_cell_value
from varar_core.comparator import ComparatorRegistration, is_media_type_pattern
from varar_core.step_index import StepScan, step_scan
from varar_core.step_role import StepKind

# A step handler: receives the context state plus any matched arguments
StepHandler = Callable[..., Any]

# Accepted regexp forms for define_parameter_type
RegexpInput = Union[str, Pattern, list[Union[str, Pattern]]]

# A parameter type's display formatter: value -> the document's notation.
# Presentation only — never part of matching or comparison verdicts.
ParameterFormat = Callable[[Any], str]


@dataclass(frozen=True)
class StepRegistration:
    """One registered step definition. ``compiled`` is the CucumberExpression;
    ``scan`` (a StepScan) is derived from it when the step is registered: what
    the matcher scans sentences with."""

    expression: str
    expression_source_file: str
    expression_source_line: int
    handler: StepHandler
    compiled: CucumberExpression
    scan: StepScan
    kind: Optional[StepKind] = None


@dataclass(frozen=True)
class Registry:
    steps: tuple[StepRegistration, ...]
    parameter_types: ParameterTypeRegistry
    # Per parameter-type display formatters, keyed by type name. Kept beside
    # the cucumber-expressions registry because ParameterType can't carry one.
    formats: Mapping[str, ParameterFormat] = field(default_factory=dict)
    # The project's comparators (ADR 0023), in registration order.
    comparators: tuple[ComparatorRegistration, ...] = ()


# Markdown emphasis, as a built-in {emph} parameter type. Matches the uniform
# emphasis notations (bold-italic, bold, italic; ``*`` and ``_`` delimiters),
# ordered longest-delimiter-first so ``**x**`` isn't half-eaten by the ``*``
# branch. Each branch captures the inner text in its own group, so only the
# outermost delimiter pair is stripped (``**_x_**`` -> ``_x_``) and editors
# highlight the value, not the markers.
EMPH_REGEXP = r"\*\*\*([^*]+)\*\*\*|___([^_]+)___|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*|_([^_]+)_"


def _seed_builtins(registry: Registry) -> Registry:
    """Seed Varar's own built-in parameter types (beyond cucumber-expressions'
    int/float/string/word). Shared by every port so oaths match identically.
    """
    return define_parameter_type(
        registry,
        name="emph",
        regexp=EMPH_REGEXP,
        # Exactly one alternation branch matches, so exactly one group is set.
        parse=lambda *groups: next((g for g in groups if g is not None), ""),
        # Emphasis is distinctive notation; don't auto-suggest it in snippets.
        use_for_snippets=False,
        # Mismatch display renders the value back in single-asterisk emphasis.
        format=lambda value: f"*{value}*",
    )


def format_string(value: Any) -> str:
    """How a {string} is written: in double quotes, in single quotes when the
    text has a double quote and no single one, and with the double quotes
    escaped when it has both."""
    text = render_cell_value(value)
    if '"' not in text:
        return f'"{text}"'
    if "'" not in text:
        return f"'{text}'"
    return '"' + text.replace('"', '\\"') + '"'


# The expression library's own types have no formatter; these write a value
# the way the oath does, so a mismatch on one can be accepted (ADR 0024).
_BUILTIN_FORMATS: Mapping[str, ParameterFormat] = {
    "int": render_cell_value,
    "float": render_cell_value,
    "word": render_cell_value,
    "string": format_string,
}


def create_registry() -> Registry:
    """Return a registry seeded with Varar's built-in parameter types."""
    empty = Registry(
        steps=(), parameter_types=ParameterTypeRegistry(), formats=dict(_BUILTIN_FORMATS)
    )
    return _seed_builtins(empty)


# The expression library reports the undefined name only inside its message.
_UNDEFINED_NAME = re.compile(r"Undefined parameter type '([^']*)'")


def add_step(
    registry: Registry,
    *,
    expression: str,
    expression_source_file: str,
    expression_source_line: int,
    handler: StepHandler,
    kind: Optional[StepKind] = None,
) -> Registry:
    """Compile *expression* and append it to *registry*.

    Returns a new Registry; the original is unchanged (ParameterTypeRegistry is
    shared by reference — see note in TS source — but never mutated here).

    Raises ValueError on duplicate expressions, mirroring the TS error message,
    and on an expression naming a parameter type nobody declared — naming the
    type, the step and where the step was defined.
    """
    duplicate = next((s for s in registry.steps if s.expression == expression), None)
    if duplicate is not None:
        raise ValueError(
            f'duplicate step definition for "{expression}" at '
            f"{duplicate.expression_source_file}:{duplicate.expression_source_line} and "
            f"{expression_source_file}:{expression_source_line}"
        )
    try:
        compiled = CucumberExpression(expression, registry.parameter_types)
    except UndefinedParameterTypeError as e:
        undefined = _UNDEFINED_NAME.search(str(e))
        name = undefined.group(1) if undefined else "?"
        raise ValueError(
            f'Undefined parameter type {{{name}}} in step "{expression}" at '
            f"{expression_source_file}:{expression_source_line}: no step file declares it"
        ) from e
    reg = StepRegistration(
        expression=expression,
        expression_source_file=expression_source_file,
        expression_source_line=expression_source_line,
        handler=handler,
        compiled=compiled,
        scan=step_scan(expression, compiled),
        kind=kind,
    )
    return Registry(
        steps=(*registry.steps, reg),
        parameter_types=registry.parameter_types,
        formats=registry.formats,
        comparators=registry.comparators,
    )


def define_parameter_type(
    registry: Registry,
    *,
    name: str,
    regexp: RegexpInput,
    parse: Optional[Callable[..., Any]] = None,
    use_for_snippets: bool = True,
    prefer_for_regexp_match: bool = False,
    format: Optional[ParameterFormat] = None,
) -> Registry:
    """Register a custom parameter type with the shared ParameterTypeRegistry.

    The registry's ParameterTypeRegistry is mutated in place (same semantics as
    the TS implementation), so previously compiled CucumberExpressions also gain
    the new type.

    Returns the same Registry object (the mutation is in-place).
    """
    # Normalise regexp to a list so ParameterType always receives a list
    if isinstance(regexp, (str, Pattern)):
        regexps: list[str | Pattern] = [regexp]
    else:
        regexps = list(regexp)

    # Default parse: identity — return the first (and usually only) group
    effective_parse: Callable[..., Any] = parse if parse is not None else (
        lambda *groups: groups[0]
    )

    pt: ParameterType = ParameterType(
        name,
        regexps,
        None,
        effective_parse,
        use_for_snippets,
        prefer_for_regexp_match,
    )
    registry.parameter_types.define_parameter_type(pt)
    if format is None:
        # Return the same object — the mutation is in the ParameterTypeRegistry
        return registry
    return Registry(
        steps=registry.steps,
        parameter_types=registry.parameter_types,
        formats={**registry.formats, name: format},
        comparators=registry.comparators,
    )


@dataclass(frozen=True)
class ParameterTypeDefinition:
    """A parameter type as a step file declared it: the type, plus where."""

    name: str
    regexp: RegexpInput
    parse: Optional[Callable[..., Any]] = None
    format: Optional[ParameterFormat] = None
    source_file: Optional[str] = None
    source_line: Optional[int] = None


@dataclass(frozen=True)
class StepDefinition:
    """A step as a step file declared it, before its expression is compiled."""

    expression: str
    expression_source_file: str
    expression_source_line: int
    handler: StepHandler
    kind: Optional[StepKind] = None


def _at(file: Optional[str], line: Optional[int]) -> str:
    return "<unknown>" if file is None else f"{file}:{line or 0}"


def build_registry(
    parameter_types: Sequence[ParameterTypeDefinition],
    steps: Sequence[StepDefinition],
    comparators: Sequence[ComparatorRegistration] = (),
) -> Registry:
    """Build a registry from everything a project's step files declared.

    Parameter types are defined FIRST, then every step is compiled against all
    of them, so a type is usable by any step whatever order the files loaded in
    — the cross-port contract conformance bundle 29 pins. ``add_step`` and
    ``define_parameter_type`` are the order-dependent folds this is made of.

    A project has one set of parameter types, so three declarations are errors
    here rather than surprises later (``ValueError``, worded as
    ``conformance/registry`` pins): a name declared twice, a name that
    redeclares a built-in, and a step naming a type nobody declared.
    Parameter-type errors are reported before step errors.

    A media type has one comparator for the whole project too (ADR 0023): a
    key that is no media type, and a key registered twice, are errors, reported
    after parameter-type errors and before step errors.
    """
    registry = create_registry()
    declared: dict[str, ParameterTypeDefinition] = {}
    for definition in parameter_types:
        name = definition.name
        where = _at(definition.source_file, definition.source_line)
        earlier = declared.get(name)
        if earlier is not None:
            raise ValueError(
                f"duplicate parameter type {{{name}}} at "
                f"{_at(earlier.source_file, earlier.source_line)} and {where}: "
                "a parameter type is declared once for the whole project"
            )
        # Anything the seeded registry already knows is a built-in: the
        # expression library's own ({int}, {word}, …) or Varar's {emph}.
        if registry.parameter_types.lookup_by_type_name(name) is not None:
            raise ValueError(
                f"parameter type {{{name}}} at {where} redeclares a built-in parameter type"
            )
        declared[name] = definition
        registry = define_parameter_type(
            registry,
            name=name,
            regexp=definition.regexp,
            parse=definition.parse,
            format=definition.format,
        )
    registered: dict[str, ComparatorRegistration] = {}
    for comparator in comparators:
        where = _at(comparator.source_file, comparator.source_line)
        if not is_media_type_pattern(comparator.media_type):
            raise ValueError(
                f'comparator for "{comparator.media_type}" at {where}: a comparator is '
                "registered for a media type (image/png) or a whole type (image/*)"
            )
        first = registered.get(comparator.media_type)
        if first is not None:
            raise ValueError(
                f"duplicate comparator for {comparator.media_type} at "
                f"{_at(first.source_file, first.source_line)} and {where}: "
                "a media type has one comparator for the whole project"
            )
        registered[comparator.media_type] = comparator
    registry = replace(registry, comparators=tuple(comparators))
    for step in steps:
        registry = add_step(
            registry,
            expression=step.expression,
            expression_source_file=step.expression_source_file,
            expression_source_line=step.expression_source_line,
            handler=step.handler,
            kind=step.kind,
        )
    return registry
