from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal, Mapping, Union

from varar_core.diagnostics import DEFAULT_DIAGNOSTIC_LEVELS, DiagnosticLevel

_KNOWN_KEYS = {"$schema", "docs", "steps", "snippets", "groups", "diagnostics"}
_KNOWN_DOCS_KEYS = {"include", "exclude"}

# A group name and a tag name share one spelling (ADR 0020).
_NAME_RE = re.compile(r"[a-z0-9][a-z0-9-]*")


@dataclass(frozen=True, slots=True)
class GlobSelector:
    """A ``glob`` group selector: the ``docs`` shape."""

    include: tuple[str, ...]
    exclude: tuple[str, ...] = ()
    select: Literal["glob"] = "glob"


@dataclass(frozen=True, slots=True)
class FileSelector:
    """A ``file`` group selector: names a selection file."""

    path: str
    select: Literal["file"] = "file"


@dataclass(frozen=True, slots=True)
class TagSelector:
    """A ``tag`` group selector: lists tag names, any one of which selects."""

    tags: tuple[str, ...]
    select: Literal["tag"] = "tag"


# A group's selector, as declared (ADR 0020).
Selector = Union[GlobSelector, FileSelector, TagSelector]

_SELECTOR_KEYS: Mapping[str, tuple[str, ...]] = {
    "glob": ("select", "include", "exclude"),
    "file": ("select", "path"),
    "tag": ("select", "tags"),
}


@dataclass(frozen=True, slots=True)
class Config:
    docs_include: tuple[str, ...] = ()
    docs_exclude: tuple[str, ...] = ()
    steps: tuple[str, ...] = ()
    snippets: Mapping[str, str] = field(default_factory=dict)
    groups: Mapping[str, Selector] = field(default_factory=dict)
    # The level of each configurable diagnostic, by code. Sparse: only the
    # codes the file names — the planner knows each one's default.
    diagnostics: Mapping[str, DiagnosticLevel] = field(default_factory=dict)


def _string_tuple(value: object, key: str, source: str) -> tuple[str, ...]:
    if value is None:
        return ()
    if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
        raise ValueError(f"{source}: '{key}' must be an array of strings")
    return tuple(value)


def _is_name(value: str) -> bool:
    return _NAME_RE.fullmatch(value) is not None


def _parse_groups(value: object, source: str) -> dict[str, Selector]:
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise ValueError(f"{source}: 'groups' must be an object")
    groups: dict[str, Selector] = {}
    for name, raw in value.items():
        where = f"groups.{name}"
        if not _is_name(name):
            raise ValueError(
                f'{source}: group name "{name}" must be lower-case letters, digits and '
                "hyphens, not starting with a hyphen"
            )
        if not isinstance(raw, dict):
            raise ValueError(f"{source}: '{where}' must be an object")
        select = raw.get("select")
        if not isinstance(select, str) or select not in _SELECTOR_KEYS:
            raise ValueError(f"{source}: '{where}.select' must be one of glob, file, tag")
        known = _SELECTOR_KEYS[select]
        for key in raw:
            if key not in known:
                raise ValueError(
                    f"{source}: unknown key '{where}.{key}' "
                    f"(known for {select}: {', '.join(known[1:])})"
                )
        if select == "glob":
            if raw.get("include") is None:
                raise ValueError(f"{source}: '{where}.include' is required")
            groups[name] = GlobSelector(
                include=_string_tuple(raw["include"], f"{where}.include", source),
                exclude=_string_tuple(raw.get("exclude"), f"{where}.exclude", source),
            )
        elif select == "file":
            path = raw.get("path")
            if not isinstance(path, str) or path == "":
                raise ValueError(f"{source}: '{where}.path' must be a non-empty string")
            groups[name] = FileSelector(path=path)
        else:
            if raw.get("tags") is None:
                raise ValueError(f"{source}: '{where}.tags' is required")
            tags = _string_tuple(raw["tags"], f"{where}.tags", source)
            for tag in tags:
                if not _is_name(tag):
                    raise ValueError(
                        f"{source}: tag \"{tag}\" in '{where}.tags' must be lower-case "
                        "letters, digits and hyphens, not starting with a hyphen"
                    )
            groups[name] = TagSelector(tags=tags)
    return groups


_LEVELS: tuple[DiagnosticLevel, ...] = ("off", "warn", "error")


def _parse_diagnostics(value: object, source: str) -> dict[str, DiagnosticLevel]:
    """``diagnostics`` maps a configurable diagnostic's code to its level. A
    code that is not configurable, or a level that is not one of the three,
    fails: a typo here would otherwise leave the default in force unnoticed."""
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise ValueError(f'{source}: "diagnostics" must be an object')
    levels: dict[str, DiagnosticLevel] = {}
    for code, level in value.items():
        if code not in DEFAULT_DIAGNOSTIC_LEVELS:
            raise ValueError(
                f'{source}: unknown key "diagnostics.{code}" '
                f"(known: {', '.join(DEFAULT_DIAGNOSTIC_LEVELS)})"
            )
        if not isinstance(level, str) or level not in _LEVELS:
            raise ValueError(f'{source}: "diagnostics.{code}" must be one of off, warn, error')
        levels[code] = level  # type: ignore[assignment]
    return levels


def parse_config(text: str, source: str) -> Config:
    """Parse ``varar.config.json`` TEXT. Pure — no filesystem.

    ``source`` only labels errors (a path, a URL, ``"<memory>"``); nothing is
    read from it. Splitting this out from :func:`read_config` is what lets
    a caller with the text already in hand — an editor buffer, an in-memory
    fixture, the LSP — validate it without inventing a file, and mirrors
    TypeScript's ``parseConfig`` / Java's ``Config.parse``.

    Malformed JSON, wrong types, or unknown keys -> ``ValueError`` starting with
    ``source`` — a typo'd config must fail loudly, never silently discover
    nothing. See conformance/config/README.md for the shared rules.
    """
    path = source
    try:
        data = json.loads(text)
    except json.JSONDecodeError as e:
        raise ValueError(f"{path}: invalid JSON: {e}") from e
    if not isinstance(data, dict):
        raise ValueError(f"{path}: top level must be an object")
    unknown = set(data) - _KNOWN_KEYS
    if unknown:
        raise ValueError(
            f"{path}: unknown key(s): {', '.join(sorted(unknown))} "
            "(known keys: docs, steps, snippets, groups, diagnostics)"
        )
    docs = data.get("docs")
    if docs is None:
        docs = {}
    if not isinstance(docs, dict):
        raise ValueError(f"{path}: 'docs' must be an object")
    unknown_docs = set(docs) - _KNOWN_DOCS_KEYS
    if unknown_docs:
        raise ValueError(f"{path}: unknown docs key(s): {', '.join(sorted(unknown_docs))}")
    snippets = data.get("snippets")
    if snippets is None:
        snippets = {}
    if not isinstance(snippets, dict) or not all(
        isinstance(k, str) and isinstance(v, str) for k, v in snippets.items()
    ):
        raise ValueError(f"{path}: 'snippets' must be an object of strings")
    return Config(
        docs_include=_string_tuple(docs.get("include"), "docs.include", path),
        docs_exclude=_string_tuple(docs.get("exclude"), "docs.exclude", path),
        steps=_string_tuple(data.get("steps"), "steps", path),
        snippets=dict(snippets),
        groups=_parse_groups(data.get("groups"), path),
        diagnostics=_parse_diagnostics(data.get("diagnostics"), path),
    )


def read_config(root: str | Path) -> Config:
    """Read ``<root>/varar.config.json``. The filesystem edge over :func:`parse_config`.

    Missing file -> empty config (tools no-op; matches every other port).
    """
    path = Path(root) / "varar.config.json"
    if not path.is_file():
        return Config()
    return parse_config(path.read_text(encoding="utf-8"), str(path))
