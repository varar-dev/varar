"""select.py — port of typescript/packages/core/src/select.ts.

Selectors (ADR 0020): what a group is made of. Each is a pure function from the
project's planned examples to a subset of them. The shell does the reading —
the config, the selection file's text, the oath paths a glob matches,
``VARAR_GROUP`` — and passes the results in.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol, Sequence, TypeVar, Union


class SelectableExample(Protocol):
    """An example as a selector sees it: the oath it is in (project-relative,
    forward slashes — the same spelling ``varar.lock`` uses), its key, its tags."""

    @property
    def oath_path(self) -> str: ...

    @property
    def key(self) -> str: ...

    @property
    def tags(self) -> Sequence[str]: ...


@dataclass(frozen=True, slots=True)
class GlobSelection:
    """A ``glob`` selector, resolved: the oath paths its include/exclude globs
    match, resolved the way ``docs`` is resolved."""

    oath_paths: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class FileSelection:
    """A ``file`` selector, resolved: the selection file's path (for messages)
    and its text."""

    path: str
    text: str


@dataclass(frozen=True, slots=True)
class TagSelection:
    """A ``tag`` selector: the tag names, any one of which selects an example."""

    tags: tuple[str, ...]


ResolvedSelector = Union[GlobSelection, FileSelection, TagSelection]


class SelectionError(Exception):
    """A selection file line that selects nothing (ADR 0020 §3): the selection
    must never shrink quietly, so the group fails instead. One error carries
    every such line, one per message line, in file order."""


E = TypeVar("E", bound=SelectableExample)


def select_examples(selector: ResolvedSelector, examples: Sequence[E]) -> tuple[E, ...]:
    """The examples a selector picks, in the order given."""
    if isinstance(selector, GlobSelection):
        paths = frozenset(selector.oath_paths)
        return tuple(ex for ex in examples if ex.oath_path in paths)
    if isinstance(selector, TagSelection):
        tags = frozenset(selector.tags)
        return tuple(ex for ex in examples if any(t in tags for t in ex.tags))
    if isinstance(selector, FileSelection):
        return _select_by_file(selector.path, selector.text, examples)
    raise TypeError(f"unknown selector: {selector!r}")


def _select_by_file(file: str, text: str, examples: Sequence[E]) -> tuple[E, ...]:
    """A selection file has the lines of ``varar.lock`` (ADR 0017), without its
    header: ``path<TAB>key`` selects that example, a path alone the whole oath.
    Blank lines and ``#`` lines are ignored; order and duplicates don't matter."""
    whole_oaths: set[str] = set()
    keys: set[tuple[str, str]] = set()
    errors: list[str] = []
    for i, raw in enumerate(text.split("\n")):
        line = raw[:-1] if raw.endswith("\r") else raw
        if line.strip() == "" or line.startswith("#"):
            continue
        where = f"{file}:{i + 1}"
        tab = line.find("\t")
        if tab == -1:
            if not any(ex.oath_path == line for ex in examples):
                errors.append(f"{where}: no example is in {line}")
            whole_oaths.add(line)
            continue
        path, key = line[:tab], line[tab + 1 :]
        if not any(ex.oath_path == path and ex.key == key for ex in examples):
            errors.append(f'{where}: no example in {path} has the key "{key}"')
        keys.add((path, key))
    if errors:
        raise SelectionError("\n".join(errors))
    return tuple(
        ex for ex in examples if ex.oath_path in whole_oaths or (ex.oath_path, ex.key) in keys
    )
