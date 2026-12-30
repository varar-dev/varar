"""result.py — port of typescript/packages/core/src/result.ts.

Immutable dataclasses for run results (CellFailure, ExampleResult, OathResults).
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Literal


@dataclass(frozen=True, slots=True)
class CellFailure:
    """One mismatched CELL as a source-offset range plus the runtime value.

    ``from_`` maps to the ``from`` field in the wire format (``from`` is a Python
    keyword); ``to`` is exclusive.  Offsets are UTF-16 code units.
    """

    from_: int  # 'from' is a Python keyword — serialised as 'from' in JSON
    to: int
    actual: str
    # The exact text to put between ``from_`` and ``to`` for the cell to pass
    # (ADR 0024). None when the producer cannot say it in the oath's notation,
    # and for a file, which is accepted by copying it.
    replacement: str | None = None
    # Set when the actual side is a file (ADR 0023): ``actual`` is then its
    # path, relative to the directory the oath path is relative to.
    media_type: str | None = None
    # How the two sides differ.
    difference: CellDifference | None = None


@dataclass(frozen=True, slots=True)
class CellDifference:
    """How a cell's two sides differ: in words, and optionally as a file (a
    picture of the difference between two images)."""

    summary: str
    path: str | None = None
    media_type: str | None = None


@dataclass(frozen=True, slots=True)
class AnchorRange:
    """Where a failure points in the source: an offset range, ``to`` exclusive.

    The failing step's match span, or the first mismatched cell's span (the
    failure_anchor rule). This is what lets a renderer underline the step that
    failed rather than the whole line it sits on. ``from_`` maps to ``from`` in
    the wire format, as in CellFailure.
    """

    from_: int
    to: int


@dataclass(frozen=True, slots=True)
class ExampleFailure:
    """The failure payload inside an ExampleResult: a step's failure, or a
    release error (ADR 0021). A release error has no step and no source span,
    so its ``line`` is the example's first line and it has no ``cells``,
    ``anchor`` or ``doc_path``."""

    line: int
    message: str
    stack: str
    cells: tuple[CellFailure, ...] | None = None
    # Optional for the same reason ``cells`` is: a result written by a port (or
    # a release) that doesn't record it still reads, and falls back to ``line``.
    anchor: AnchorRange | None = None
    # The document ``line``, ``cells`` and ``anchor`` are offsets INTO. None —
    # the overwhelming majority — means the oath itself. Set only when the
    # failing step was spliced in from another oath by a reference block (ADR
    # 0016): its spans belong to that document, and a renderer that placed them
    # in this one would underline whatever text sat at those offsets.
    doc_path: str | None = None


@dataclass(frozen=True, slots=True)
class ReferencedDocument:
    """An oath other than this one that contributed steps to the run, with its
    source hash as run (ADR 0016)."""

    path: str
    source_hash: str


@dataclass(frozen=True, slots=True)
class ExampleResult:
    """Run result for a single BDD example."""

    name: str
    # ``failed`` when the example has a ``failure`` or any ``release_failures``.
    # ``skipped`` when the run picked a group the example is not in (ADR
    # 0020): it did not run, and has neither.
    status: Literal["passed", "failed", "skipped"]
    lines: tuple[int, ...]
    # What failed in the example's steps. None when they passed — also when
    # only releasing the state failed.
    failure: ExampleFailure | None = None
    # Errors raised while releasing the example's state (ADR 0021), reported in
    # addition to ``failure``, never instead of it. Empty when there were none
    # (and then absent from the wire).
    release_failures: tuple[ExampleFailure, ...] = ()


# The wire-format version of .varar/<oath>.json this port writes (ADR 0014;
# 3 adds ``releaseFailures``, ADR 0021).
RESULTS_VERSION = 3


@dataclass(frozen=True, slots=True)
class OathResults:
    """The persisted run result for one oath file (.varar/<oath>.json, or
    .varar/<group>/<oath>.json for a run that picked a group)."""

    version: int  # always RESULTS_VERSION
    oath_path: str  # POSIX separators, relative to cwd
    source_hash: str  # hashSource(oath source) at run time
    examples: tuple[ExampleResult, ...]
    # Every OTHER document this run's steps came from — the oaths a reference
    # block pulled steps in from (ADR 0016), with their hashes as run. Empty
    # when no step was spliced in, which is the common case.
    documents: tuple[ReferencedDocument, ...] = ()
    # The group the run picked with VARAR_GROUP (ADR 0020). None when it ran
    # every example (and then absent from the wire).
    group: str | None = None


def to_wire(results: OathResults) -> dict:
    """Project OathResults onto the JSON shape of ``.varar/<oath>.json``.

    The wire format is the TypeScript one (ADR 0014): camelCase names, ``from``
    where Python must say ``from_``, declaration order, and the optional members
    absent rather than null so a reader that predates them still parses the
    file. Pure — the writing is the shell's job.
    """

    def cell(c: CellFailure) -> dict:
        out: dict = {"from": c.from_, "to": c.to, "actual": c.actual}
        if c.replacement is not None:
            out["replacement"] = c.replacement
        if c.media_type is not None:
            out["mediaType"] = c.media_type
        if c.difference is not None:
            difference: dict = {"summary": c.difference.summary}
            if c.difference.path is not None:
                difference["path"] = c.difference.path
            if c.difference.media_type is not None:
                difference["mediaType"] = c.difference.media_type
            out["difference"] = difference
        return out

    def failure(f: ExampleFailure) -> dict:
        out: dict = {"line": f.line, "message": f.message, "stack": f.stack}
        if f.cells:
            out["cells"] = [cell(c) for c in f.cells]
        if f.anchor is not None:
            out["anchor"] = {"from": f.anchor.from_, "to": f.anchor.to}
        if f.doc_path is not None:
            out["docPath"] = f.doc_path
        return out

    def example(e: ExampleResult) -> dict:
        out: dict = {"name": e.name, "status": e.status, "lines": list(e.lines)}
        if e.failure is not None:
            out["failure"] = failure(e.failure)
        if e.release_failures:
            out["releaseFailures"] = [failure(f) for f in e.release_failures]
        return out

    out: dict = {"version": results.version}
    if results.group is not None:
        out["group"] = results.group
    out |= {
        "oathPath": results.oath_path,
        "sourceHash": results.source_hash,
    }
    if results.documents:
        out["documents"] = [
            {"path": d.path, "sourceHash": d.source_hash} for d in results.documents
        ]
    out["examples"] = [example(e) for e in results.examples]
    return out
