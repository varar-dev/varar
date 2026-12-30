"""results.py — persist run results for the language server (ADR 0014).

The shell half of the run-result contract: the core builds the payload, this
writes ``<root>/.varar/<oath_path>.json`` so the (language-neutral) LSP can turn
a failure into an editor diagnostic. Port of the TypeScript vitest reporter's
writing half; every adapter in this port feeds the same collector, so pytest and
unittest cannot drift from each other.
"""
from __future__ import annotations

import json
from pathlib import Path

from varar_core.cell_diff import FileContent
from varar_core.failure import produced_files
from varar_core.hash import hash_source
from varar_core.result import (
    RESULTS_VERSION,
    ExampleResult,
    OathResults,
    ReferencedDocument,
    to_wire,
)


def result_file_path(root: Path, oath_path: str, group: str | None = None) -> Path:
    """``<root>/.varar/<oath_path>.json`` — the file the LSP watches. A run that
    picked a group (ADR 0020) writes under ``.varar/<group>/`` instead, so it
    never overwrites the full run's result and each level's verdict can be read
    side by side."""
    base = root / ".varar" if group is None else root / ".varar" / group
    return base / f"{oath_path}.json"


def write_oath_results(root: Path, results: OathResults) -> Path:
    """Write one oath's results. 2-space indent + trailing newline, matching
    ``JSON.stringify(results, null, 2)`` in the TypeScript port byte-for-byte —
    including leaving non-ASCII unescaped."""
    out = result_file_path(root, results.oath_path, results.group)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(
        json.dumps(to_wire(results), indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    return out


def _document_order(result: ExampleResult) -> tuple[int, str]:
    """Sort key putting examples in document order.

    A test framework reports examples in ITS order — unittest sorts by method
    name, minitest randomises, cargo runs in parallel — so the order results are
    recorded in is not the order they appear in the oath. The file is a
    cross-port contract read by tools that diff runs, so it is written in
    document order everywhere. Name breaks ties for examples sharing a line.
    """
    return (result.lines[0] if result.lines else 0, result.name)


class ResultsCollector:
    """Accumulates each oath's example results across a run, then writes them.

    A test framework hands back one example at a time and only says "the run is
    over" at the end, so the results for an oath cannot be written until then.
    Passing oaths are written too — a stale file would otherwise keep an
    already-fixed diagnostic on screen.
    """

    def __init__(self, group: str | None = None) -> None:
        # The group the run picked (ADR 0020), or None when it ran everything.
        self._group = group
        self._sources: dict[str, str] = {}
        self._examples: dict[str, list[ExampleResult]] = {}
        # Per oath: the OTHER documents its steps were spliced in from (ADR
        # 0016), as path -> source. Their hashes go in the payload so a consumer
        # can tell a stale failure from a live one.
        self._documents: dict[str, dict[str, str]] = {}
        # The files failures produced (ADR 0023): each mismatched image as the
        # sensor returned it, and a picture of the difference. By path, so a
        # later failure at the same place replaces an earlier one.
        self._produced: dict[str, FileContent] = {}

    def produce(self, error: object) -> None:
        """Keep the files *error* produced, to be written with the results. The
        run result names them by path, so they are written beside it."""
        for file in produced_files(error):
            self._produced[file.path] = file

    def record(
        self,
        oath_path: str,
        source: str,
        result: ExampleResult,
        referenced_sources: dict[str, str] | None = None,
    ) -> None:
        self._sources[oath_path] = source
        self._examples.setdefault(oath_path, []).append(result)
        if referenced_sources:
            self._documents.setdefault(oath_path, {}).update(referenced_sources)

    def write_all(self, root: Path) -> list[Path]:
        written = []
        for oath_path, examples in self._examples.items():
            results = OathResults(
                version=RESULTS_VERSION,
                oath_path=oath_path,
                source_hash=hash_source(self._sources[oath_path]),
                examples=tuple(sorted(examples, key=_document_order)),
                documents=tuple(
                    ReferencedDocument(path=path, source_hash=hash_source(text))
                    for path, text in sorted(self._documents.get(oath_path, {}).items())
                ),
                group=self._group,
            )
            written.append(write_oath_results(root, results))
        for file in self._produced.values():
            out = root / file.path
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(file.bytes)
        return written
