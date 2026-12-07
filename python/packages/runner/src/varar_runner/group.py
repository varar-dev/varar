"""group.py — the shell half of ADR 0020 (port of runner/src/group.ts).

Which group this run picked, and its selector with everything outside the core
already read. The core's ``select_examples`` does the picking.
"""
from __future__ import annotations

import os
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path

from varar_config import Config, FileSelector, GlobSelector
from varar_core.select import (
    FileSelection,
    GlobSelection,
    ResolvedSelector,
    TagSelection,
    select_examples,
)
from varar_runner.discovery import find_oaths

# Why an example outside the picked group did not run: the reason the adapter
# hands its framework's native skip.
SKIP_REASON = "not in the group picked with VARAR_GROUP"


def group_from_env(env: Mapping[str, str] | None = None) -> str | None:
    """The group ``VARAR_GROUP`` names, or None when it is unset or empty —
    then every example runs."""
    group = (os.environ if env is None else env).get("VARAR_GROUP")
    return group if group else None


def unknown_group_message(group: str, declared: Sequence[str]) -> str:
    """A run that picks a group the config does not declare must fail before
    any example runs — never fall back to running everything, or nothing."""
    names = sorted(declared)
    return f"VARAR_GROUP={group} names no group in varar.config.json" + (
        " (it declares no groups)" if not names else f" (declared: {', '.join(names)})"
    )


def resolve_group(
    root: Path, config: Config, group: str, oath_paths: Sequence[str]
) -> ResolvedSelector:
    """The selector of *group*, resolved against the project at *root*:

    - glob: the discovered oaths its globs match, as ``docs`` is matched;
    - file: the selection file's text;
    - tag: the tags.

    *oath_paths* are the discovered oaths (POSIX, relative to *root*): a glob
    never selects an oath ``docs`` does not discover. Raises ``ValueError`` for
    an undeclared group or a missing selection file.
    """
    selector = config.groups.get(group)
    if selector is None:
        raise ValueError(unknown_group_message(group, list(config.groups)))
    if isinstance(selector, GlobSelector):
        discovered = set(oath_paths)
        matched = (
            Path(os.path.abspath(p)).relative_to(Path(os.path.abspath(root)), walk_up=True).as_posix()
            for p in find_oaths(selector.include, selector.exclude, root)
        )
        return GlobSelection(oath_paths=tuple(p for p in matched if p in discovered))
    if isinstance(selector, FileSelector):
        path = root / selector.path
        if not path.is_file():
            raise ValueError(
                f'{selector.path}: the selection file of group "{group}" does not exist'
            )
        return FileSelection(path=selector.path, text=path.read_text(encoding="utf-8"))
    return TagSelection(tags=tuple(selector.tags))


def selection_file_share(text: str, oath_path: str) -> str:
    """An adapter that plans one oath at a time selects from that oath's
    examples alone. A selection file's lines for OTHER oaths would then be
    reported as selecting nothing, so each oath gets the file with every other
    oath's lines blanked — line numbers stay those of the file, so messages
    still point at the right line."""
    return _keep_lines(text, lambda oath: oath == oath_path)


def stray_lines(text: str, oath_paths: Sequence[str]) -> str:
    """Only the selection file lines naming no discovered oath — they belong to
    no oath's share, so the adapter checks them once against no examples."""
    known = set(oath_paths)
    return _keep_lines(text, lambda oath: oath not in known)


def _keep_lines(text: str, keep: Callable[[str], bool]) -> str:
    out = []
    for raw in text.split("\n"):
        oath = _line_oath(raw)
        out.append(raw if oath is not None and keep(oath) else "")
    return "\n".join(out)


def _line_oath(raw: str) -> str | None:
    """The oath a selection file line names, or None for a blank or ``#`` line."""
    line = raw[:-1] if raw.endswith("\r") else raw
    if line.strip() == "" or line.startswith("#"):
        return None
    tab = line.find("\t")
    return line if tab == -1 else line[:tab]


@dataclass(frozen=True, slots=True)
class PickedGroup:
    """The group a run picked and its resolved selector."""

    name: str
    selector: ResolvedSelector


def pick_group(
    root: Path, config: Config, oath_paths: Sequence[str], env: Mapping[str, str] | None = None
) -> PickedGroup | None:
    """Read ``VARAR_GROUP`` and resolve it, or None when no group was picked.

    An undeclared group, a missing selection file, or a selection file line
    naming no discovered oath raises here — ``ValueError`` or the core's
    ``SelectionError`` — for the adapter to fail the run before any example
    runs. Lines naming a discovered oath are checked when that oath plans
    (:func:`selected_keys`).
    """
    name = group_from_env(env)
    if name is None:
        return None
    selector = resolve_group(root, config, name, oath_paths)
    if isinstance(selector, FileSelection):
        select_examples(
            FileSelection(path=selector.path, text=stray_lines(selector.text, oath_paths)), ()
        )
    return PickedGroup(name=name, selector=selector)


@dataclass(frozen=True, slots=True)
class _Selectable:
    oath_path: str
    key: str
    tags: tuple[str, ...]


def selected_keys(
    picked: PickedGroup | None, oath_path: str, examples: Sequence[object]
) -> frozenset[str] | None:
    """The keys of one oath's *examples* (planned examples: ``key``, ``tags``)
    the picked group selects, or None when no group was picked. A selection
    file line of this oath that selects nothing raises the core's
    ``SelectionError``: the selection must not shrink quietly."""
    if picked is None:
        return None
    selector = picked.selector
    if isinstance(selector, FileSelection):
        selector = FileSelection(
            path=selector.path, text=selection_file_share(selector.text, oath_path)
        )
    selectable = [
        _Selectable(oath_path=oath_path, key=ex.key, tags=tuple(ex.tags))  # type: ignore[attr-defined]
        for ex in examples
    ]
    return frozenset(ex.key for ex in select_examples(selector, selectable))
