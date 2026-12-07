"""test_selection_conformance.py — the selection conformance corpus.

For every case under conformance/selection/cases/, in name order: run the pure
``select_examples`` on the case's selector and examples. When ``error`` is null
it must succeed and the selected examples, written ``oathPath<TAB>key``, must
equal ``selected`` in order; otherwise it must fail with exactly that message.
See conformance/selection/README.md.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import pytest

from varar_core.select import (
    FileSelection,
    GlobSelection,
    ResolvedSelector,
    SelectionError,
    TagSelection,
    select_examples,
)

# python/packages/core/tests/ -> parents[4] = repo root
CASES_DIR = Path(__file__).resolve().parents[4] / "conformance" / "selection" / "cases"
CASES = sorted(CASES_DIR.glob("*.json"))


@dataclass(frozen=True, slots=True)
class _Example:
    oath_path: str
    key: str
    tags: tuple[str, ...]


def _selector(raw: dict) -> ResolvedSelector:
    select = raw["select"]
    if select == "glob":
        return GlobSelection(oath_paths=tuple(raw["oathPaths"]))
    if select == "file":
        return FileSelection(path=raw["path"], text=raw["text"])
    if select == "tag":
        return TagSelection(tags=tuple(raw["tags"]))
    raise ValueError(f"unknown selector {select!r}")


def test_the_corpus_is_not_empty() -> None:
    # An empty parametrize list would pass by collecting nothing.
    assert CASES, f"no selection cases found in {CASES_DIR}"


@pytest.mark.parametrize("case_path", CASES, ids=lambda p: p.stem)
def test_selection_case(case_path: Path) -> None:
    case = json.loads(case_path.read_text(encoding="utf-8"))
    examples = [_Example(e["oathPath"], e["key"], tuple(e["tags"])) for e in case["examples"]]
    selector = _selector(case["selector"])
    if case["error"] is None:
        picked = [f"{e.oath_path}\t{e.key}" for e in select_examples(selector, examples)]
        assert picked == case["selected"]
    else:
        with pytest.raises(SelectionError) as info:
            select_examples(selector, examples)
        assert str(info.value) == case["error"]
