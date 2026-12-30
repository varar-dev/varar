"""test_registry_conformance.py — the registry conformance corpus.

For every case under conformance/registry/cases/, in name order: build a
registry with the pure core's ``build_registry`` from the case's parameter
types (identity parse), its comparators (one that finds no difference) and
then its steps (a handler that does nothing). When the
case's ``error`` is null the build must succeed; otherwise it must fail with
exactly that message. See conformance/registry/README.md.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from varar_core.comparator import ComparatorRegistration
from varar_core.registry import ParameterTypeDefinition, StepDefinition, build_registry

# python/packages/core/tests/ -> parents[4] = repo root
CASES_DIR = Path(__file__).resolve().parents[4] / "conformance" / "registry" / "cases"
CASES = sorted(CASES_DIR.glob("*.json"))


def test_the_corpus_is_not_empty() -> None:
    # An empty parametrize list would pass by collecting nothing.
    assert CASES, f"no registry cases found in {CASES_DIR}"


def _build(case: dict):
    return build_registry(
        [
            ParameterTypeDefinition(
                name=t["name"],
                regexp=t["regexp"],
                parse=lambda *groups: groups[0],
                source_file=t["sourceFile"],
                source_line=t["sourceLine"],
            )
            for t in case["parameterTypes"]
        ],
        [
            StepDefinition(
                expression=s["expression"],
                expression_source_file=s["sourceFile"],
                expression_source_line=s["sourceLine"],
                handler=lambda *args: None,
                kind=s["kind"],
            )
            for s in case["steps"]
        ],
        # Absent in the cases that are not about comparators (ADR 0023).
        [
            ComparatorRegistration(
                media_type=c["mediaType"],
                compare=lambda expected, returned: None,
                source_file=c["sourceFile"],
                source_line=c["sourceLine"],
            )
            for c in case.get("comparators", [])
        ],
    )


@pytest.mark.parametrize("path", CASES, ids=lambda p: p.stem)
def test_registry_case(path: Path) -> None:
    case = json.loads(path.read_text(encoding="utf-8"))
    expected = case["error"]
    if expected is None:
        registry = _build(case)
        assert [s.expression for s in registry.steps] == [s["expression"] for s in case["steps"]]
        return
    with pytest.raises(Exception) as raised:
        _build(case)
    assert str(raised.value) == expected
