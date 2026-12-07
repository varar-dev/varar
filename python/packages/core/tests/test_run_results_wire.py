"""The cross-port wire format of .varar/<oath_path>.json (ADR 0014).

Every port builds this same value; the parsed result must match — see
conformance/run-results/README.md for what that pins, and why
the bundle goldens don't cover it.
"""
from __future__ import annotations

import json
from pathlib import Path

from varar_core.result import (
    AnchorRange,
    CellFailure,
    ExampleFailure,
    ExampleResult,
    OathResults,
    RESULTS_VERSION,
    ReferencedDocument,
    to_wire,
)

EXPECTED = Path(__file__).resolve().parents[4] / "conformance/run-results/expected.json"

RESULTS = OathResults(
    version=RESULTS_VERSION,
    group="browser",
    oath_path="varar/library.md",
    source_hash="fnv1a:1622dfca",
    documents=(
        ReferencedDocument(path="varar/shared/loans.md", source_hash="fnv1a:2f0e1d3c"),
    ),
    examples=(
        ExampleResult(
            name="Maya borrowed *Emma*, due back on June 1, 2026",
            status="passed",
            lines=(3, 4),
        ),
        ExampleResult(
            name="Ben borrowed *Dune* for £2.50 & kept it",
            status="failed",
            lines=(13, 14),
            failure=ExampleFailure(
                line=14,
                message="expected £2.50 but was £3.00\nand the library <refused>",
                stack="<stack>",
                cells=(CellFailure(from_=71, to=77, actual="£3.00"),),
                anchor=AnchorRange(from_=60, to=90),
            ),
        ),
        ExampleResult(
            name="Noor borrowed *Kindred*",
            status="failed",
            lines=(8, 9),
            failure=ExampleFailure(
                line=9, message="expected the library to refuse", stack="<stack>"
            ),
        ),
        # A failure inside a section this oath referenced (ADR 0016): every
        # offset is into varar/shared/loans.md, named by doc_path and hashed in
        # documents. lines holds only this oath's own lines.
        ExampleResult(
            name="An overdue loan blocks a new one",
            status="failed",
            lines=(20,),
            failure=ExampleFailure(
                line=6,
                message="expected 3 but was 2",
                stack="<stack>",
                cells=(CellFailure(from_=41, to=42, actual="2"),),
                anchor=AnchorRange(from_=41, to=42),
                doc_path="varar/shared/loans.md",
            ),
        ),
        # Releasing the state failed after the steps passed (ADR 0021): no
        # failure, only release_failures, each on the example's first line.
        ExampleResult(
            name="Kai borrowed *Beloved*",
            status="failed",
            lines=(24, 25),
            release_failures=(
                ExampleFailure(line=24, message="the server did not stop", stack="<stack>"),
            ),
        ),
        # Releasing failed beside the example's own failure: both are kept.
        ExampleResult(
            name="Ida borrowed *Middlemarch*",
            status="failed",
            lines=(28,),
            failure=ExampleFailure(
                line=28, message="expected the library to agree", stack="<stack>"
            ),
            release_failures=(
                ExampleFailure(line=28, message="the page did not close", stack="<stack>"),
                ExampleFailure(line=28, message="the server did not stop", stack="<stack>"),
            ),
        ),
        # The run picked a group this example is not in (ADR 0020): it did not
        # run, so it has neither failure nor release_failures.
        ExampleResult(name="Lea borrowed *Persuasion*", status="skipped", lines=(31, 32)),
    ),
)


def test_the_wire_format_matches_the_cross_port_fixture() -> None:
    # By CONTENT: the file has to SAY the same thing in every port — field names,
    # the shapes, and an optional member absent rather than null.
    written = json.dumps(to_wire(RESULTS), indent=2, ensure_ascii=False) + "\n"
    assert json.loads(written) == json.loads(EXPECTED.read_text(encoding="utf-8"))
