"""conformance.py — var-doc, registry, plan, and trace artifact projections.

Port of toDocArtifact, toRegistryArtifact, toPlanArtifact, toFailureArtifact,
and runConformance from typescript/packages/core/src/conformance.ts.
Serializes a Doc AST / Registry / ExecutionPlan / trace to the camelCase wire
dicts expected by the conformance golden files.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Any

from cucumber_expressions.expression import CucumberExpression

from varar_core.ast import (
    Blockquote,
    Example,
    Fence,
    Heading,
    Image,
    ListItem,
    Paragraph,
    Row,
    SegmentOffset,
    Table,
    TagComment,
    ThematicBreak,
    Doc,
)
from varar_core.cell_diff import ReturnShapeError, cell_extras, is_cell_mismatch_error
from varar_core.comparator import ComparatorError
from varar_core.diagnostics import DiagnosticLevels
from varar_core.execute import (
    CollectPorts,
    CreateContext,
    ReleaseContext,
    StepObservation,
    collect_examples,
    is_unexpected_pass_error,
)
from varar_core.failure_anchor import failure_anchor
from varar_core.plan import ExecutionPlan
from varar_core.plan import plan as build_plan
from varar_core.reference import OathWorkspace, empty_workspace
from varar_core.registry import Registry
from varar_core.release import message_of, read_release_failures
from varar_core.span import Span


@dataclass(frozen=True, slots=True)
class BundleArtifacts:
    """Typed container for the four-artifact conformance bundle."""

    doc: dict[str, Any]
    registry: dict[str, Any]
    plan: dict[str, Any]
    trace: dict[str, Any]


# ---------------------------------------------------------------------------
# Registry artifact projection
# ---------------------------------------------------------------------------


def parameter_type_names(compiled: CucumberExpression) -> list[str]:
    """Return parameter-type names in source order from a compiled expression.

    Port of ``parameterTypeNames`` in conformance.ts.  The TS implementation
    walks ``compiled.ast`` collecting ``NodeType.parameter`` nodes; in Python
    ``CucumberExpression`` does not expose ``.ast``, but ``compiled.parameter_types``
    is populated in source order by ``rewrite_parameter`` during ``__init__``,
    giving identical results.
    """
    return [pt.name for pt in compiled.parameter_types]


def to_registry_artifact(
    registry: Registry,
    parameter_types: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    """Project a Registry to the camelCase wire dict for the registry artifact.

    Port of ``toRegistryArtifact`` from conformance.ts.
    """
    if parameter_types is None:
        parameter_types = []
    return {
        "steps": [
            {
                "expression": s.expression,
                "parameterTypeNames": parameter_type_names(s.compiled),
            }
            for s in registry.steps
        ],
        "parameterTypes": [
            {"name": p["name"], "regexp": p["regexp"]} for p in parameter_types
        ],
        # The media types a comparator is registered for (ADR 0023), sorted.
        # Absent when the bundle registers none.
        **(
            {"comparators": sorted(c.media_type for c in registry.comparators)}
            if registry.comparators
            else {}
        ),
    }


def _span(s: Span) -> dict[str, Any]:
    return {
        "startOffset": s.start_offset,
        "endOffset": s.end_offset,
        "startLine": s.start_line,
        "startCol": s.start_col,
        "endLine": s.end_line,
        "endCol": s.end_col,
    }


def _segment(so: SegmentOffset) -> dict[str, Any]:
    return {
        "textOffset": so.text_offset,
        "sourceOffset": so.source_offset,
    }


def _row(r: Row) -> dict[str, Any]:
    return {
        "cells": list(r.cells),
        "cellSpans": [_span(cs) for cs in r.cell_spans],
        "span": _span(r.span),  # type: ignore[arg-type]
    }


def _block(b: Heading | Paragraph | ListItem | Blockquote | Table | Fence | ThematicBreak) -> dict[str, Any]:
    if isinstance(b, Paragraph):
        return {
            "kind": b.kind,
            "text": b.text,
            "span": _span(b.span),  # type: ignore[arg-type]
            "segmentMap": [_segment(so) for so in b.segment_map],
        }
    if isinstance(b, Heading):
        return {
            "kind": b.kind,
            "level": b.level,
            "text": b.text,
            "span": _span(b.span),  # type: ignore[arg-type]
        }
    if isinstance(b, ListItem):
        return {
            "kind": b.kind,
            "text": b.text,
            "span": _span(b.span),  # type: ignore[arg-type]
            "segmentMap": [_segment(so) for so in b.segment_map],
            "ordered": b.ordered,
            "markerSpan": _span(b.marker_span),  # type: ignore[arg-type]
        }
    if isinstance(b, Blockquote):
        return {
            "kind": b.kind,
            "text": b.text,
            "span": _span(b.span),  # type: ignore[arg-type]
            "segmentMap": [_segment(so) for so in b.segment_map],
        }
    if isinstance(b, Table):
        return {
            "kind": b.kind,
            "span": _span(b.span),  # type: ignore[arg-type]
            "header": _row(b.header),  # type: ignore[arg-type]
            "rows": [_row(r) for r in b.rows],
        }
    if isinstance(b, Fence):
        return {
            "kind": b.kind,
            "span": _span(b.span),  # type: ignore[arg-type]
            "info": b.info,
            "body": b.body,
            "bodySpan": _span(b.body_span),  # type: ignore[arg-type]
        }
    if isinstance(b, Image):
        image: dict[str, Any] = {
            "kind": b.kind,
            "span": _span(b.span),  # type: ignore[arg-type]
            "alt": b.alt,
            "target": b.target,
            "targetSpan": _span(b.target_span),  # type: ignore[arg-type]
        }
        if b.title is not None:
            image["title"] = b.title
        return image
    if isinstance(b, ThematicBreak):
        return {
            "kind": b.kind,
            "span": _span(b.span),  # type: ignore[arg-type]
        }
    raise TypeError(f"Unknown block type: {type(b)}")  # pragma: no cover


def _example(ex: Example) -> dict[str, Any]:
    return {
        "scopeStack": list(ex.scope_stack),
        "span": _span(ex.span),  # type: ignore[arg-type]
        "body": [_block(b) for b in ex.body],
        "precededByDelimiter": ex.preceded_by_delimiter,
        "tags": list(ex.tags),
    }


def _tag_comment(c: TagComment) -> dict[str, Any]:
    result: dict[str, Any] = {
        "tags": list(c.tags),
        "span": _span(c.span),
        "target": c.target,
    }
    if c.example is not None:
        result["example"] = c.example
    return result


def to_doc_artifact(doc: Doc) -> dict[str, Any]:
    """Project a Doc to the camelCase wire dict for the var-doc artifact."""
    return {
        "path": doc.path,
        "examples": [_example(ex) for ex in doc.examples],
        "orphanAttachments": [_block(b) for b in doc.orphan_attachments],
        "headings": [_block(h) for h in doc.headings],
        # The tag comments and what each tags (ADR 0020). Pinned so a port that
        # parses comments but attaches tags differently goes red.
        "tagComments": [_tag_comment(c) for c in doc.tag_comments],
    }


# ---------------------------------------------------------------------------
# Plan artifact projection
# ---------------------------------------------------------------------------


def _doc_string(ds: Any) -> dict[str, Any]:
    return {
        "content": ds.content,
        "contentType": ds.content_type,
        "span": _span(ds.span),
    }


def to_plan_artifact(plan: ExecutionPlan) -> dict[str, Any]:
    """Project an ExecutionPlan to the camelCase wire dict for the plan artifact.

    Port of ``toPlanArtifact`` from conformance.ts.
    """

    def _step(step: Any) -> dict[str, Any]:
        step_names = parameter_type_names(step.step_def.compiled)
        result: dict[str, Any] = {
            "text": step.text,
            "matchSpan": _span(step.match_span),
            "paramSpans": [_span(s) for s in step.param_spans],
            "matchedExpression": step.step_def.expression,
            "args": [
                {
                    "value": value,
                    "parameterType": step_names[i] if i < len(step_names) else None,
                }
                for i, value in enumerate(step.param_texts)
            ],
        }
        # Present only on a step a reference block spliced in from another oath
        # (ADR 0016): the document its spans belong to.
        if step.doc_path is not None:
            result["docPath"] = step.doc_path
        if step.data_table is not None:
            result["dataTable"] = _block(step.data_table)
        if step.doc_string is not None:
            result["docString"] = _doc_string(step.doc_string)
        if step.image is not None:
            # Everything but the comparator, which is a function.
            image: dict[str, Any] = {
                "target": step.image.target,
                "alt": step.image.alt,
                "span": _span(step.image.span),
            }
            if step.image.path is not None:
                image["path"] = step.image.path
            if step.image.media_type is not None:
                image["mediaType"] = step.image.media_type
            if step.image.title is not None:
                image["title"] = step.image.title
            result["image"] = image
        return result

    def _planned_example(ex: Any) -> dict[str, Any]:
        result: dict[str, Any] = {
            "name": ex.name,
            "key": ex.key,
            "scopeStack": list(ex.scope_stack),
            "span": _span(ex.span),
            "tags": list(ex.tags),
            "expectedOutcome": ex.expected_outcome if ex.expected_outcome is not None else "pass",
        }
        if ex.expected_error_message is not None:
            result["expectedErrorMessage"] = ex.expected_error_message
        result["steps"] = [_step(s) for s in ex.steps]
        return result

    return {
        "examples": [_planned_example(ex) for ex in plan.examples],
        "diagnostics": [
            {
                "code": d.code,
                "severity": d.severity,
                "span": _span(d.span),
            }
            for d in plan.diagnostics
        ],
    }


# ---------------------------------------------------------------------------
# Trace artifact projection
# ---------------------------------------------------------------------------


def _file_stem(path: str) -> str:
    """Return the file stem: ``path/to/foo.steps.py`` -> ``foo.steps``.

    Port of ``fileStem`` from conformance.ts.  Strips the final extension so
    that ``foo.steps.py`` becomes ``foo.steps`` and ``foo.py`` becomes ``foo``.
    """
    base = os.path.basename(path)
    # Strip the last extension only (same as TS: base.replace(/\\.[^.]+$/, ''))
    stem, _ext = os.path.splitext(base)
    return stem


def to_failure_artifact(error: object, match_span: Span) -> dict[str, Any]:
    """Project an execution error to a FailureArtifact dict.

    Port of ``toFailureArtifact`` from conformance.ts.  ``line`` is the failing
    step's ``match_span.start_line`` (1-based) and ``anchor`` is where the
    failure points — the failure_anchor rule (first failing cell span / doc
    string body / the step's match span).  Both are deterministic source
    positions, never scraped from a traceback, so every port reproduces them;
    pinning ``anchor`` in the goldens is what keeps each port's editor-facing
    failure location (stack augmentation) from drifting.
    """
    line = match_span.start_line
    anchor = _span(failure_anchor(error, match_span))
    if is_cell_mismatch_error(error):
        return {
            "kind": "cell-mismatch",
            "line": line,
            "anchor": anchor,
            "message": str(error),
            "cells": [
                {
                    "label": c.label,
                    "expected": c.expected.text,
                    "actual": c.actual.text,
                    "span": _span(c.span),
                    **cell_extras(c),
                }
                for c in error.cells
            ],
        }
    if isinstance(error, ComparatorError):
        return {"kind": "comparator", "line": line, "anchor": anchor, "message": str(error)}
    if isinstance(error, ReturnShapeError):
        return {"kind": "return-shape", "line": line, "anchor": anchor, "message": str(error)}
    if is_unexpected_pass_error(error):
        return {"kind": "unexpected-pass", "line": line, "anchor": anchor, "message": str(error)}
    return {"kind": "thrown", "line": line, "anchor": anchor}


def run_conformance(
    doc: Doc,
    registry: Registry,
    create_context: CreateContext,
    parameter_types: tuple[dict[str, str], ...] = (),
    # The other oaths in the bundle, for a bundle whose oath references them
    # (ADR 0016). A single-document bundle passes nothing.
    workspace: OathWorkspace | None = None,
    # Releases what each example's state acquired (ADR 0021).
    release_context: ReleaseContext | None = None,
    # The bundle's `diagnostics.json`, when it has one: the level of each
    # configurable diagnostic, as varar.config.json's `diagnostics` gives it.
    levels: DiagnosticLevels | None = None,
) -> BundleArtifacts:
    """Run all examples and return the four-artifact bundle as a typed BundleArtifacts.

    Port of ``runConformance`` from conformance.ts.
    """
    execution = build_plan(doc, registry, workspace or empty_workspace(), levels)

    # Accumulate step observations keyed by example index.
    observed: dict[int, list[StepObservation]] = {}

    class _RecordingObserver:
        def step(self, o: StepObservation) -> None:
            lst = observed.setdefault(o.example_index, [])
            lst.append(o)

    class _NullReporter:
        def diagnostic(self, _d: Any) -> None:
            pass

    queue = collect_examples(
        execution,
        CollectPorts(
            reporter=_NullReporter(),
            create_context=create_context,
            observer=_RecordingObserver(),
            release_context=release_context,
        ),
    )

    trace_examples = []
    for k, queued in enumerate(queue):
        outcome: str = "pass"
        released: tuple[BaseException, ...] = ()
        try:
            queued.run()
        except Exception as err:
            outcome = "fail"
            released = read_release_failures(err)

        planned = execution.examples[k]
        obs_list = observed.get(k, [])

        steps = []
        for i, step in enumerate(planned.steps):
            # Select the fail observation if any, else the last; skipped if none.
            ordinal = i + 1
            matches = [x for x in obs_list if x.ordinal == ordinal]
            o = next((m for m in matches if m.outcome == "fail"), None)
            if o is None and matches:
                o = matches[-1]

            step_outcome: str = o.outcome if o is not None else "skipped"
            step_dict: dict[str, Any] = {
                "exampleName": queued.name,
                "ordinal": ordinal,
                "stepText": step.text,
                "matchedExpression": step.step_def.expression,
                "contextKey": {
                    "exampleName": queued.name,
                    "stepFile": _file_stem(step.step_def.expression_source_file),
                },
                "outcome": step_outcome,
            }
            if step_outcome == "fail":
                step_dict["failure"] = to_failure_artifact(
                    o.error if o is not None else None,
                    step.match_span,
                )
            steps.append(step_dict)

        example_dict: dict[str, Any] = {"name": queued.name, "outcome": outcome, "steps": steps}
        if released:
            # An error raised while releasing the example's state (ADR 0021)
            # has no step, so its line is the example's first line in this
            # oath. Unlike a step's ``thrown``, its message IS pinned: the
            # bundle's step files raise the same text in every port.
            first = next((s for s in planned.steps if s.doc_path is None), None)
            if first is None and planned.steps:
                first = planned.steps[0]
            first_line = first.match_span.start_line if first is not None else 0
            example_dict["releaseFailures"] = [
                {"kind": "thrown", "line": first_line, "message": message_of(e)}
                for e in released
            ]
        trace_examples.append(example_dict)

    return BundleArtifacts(
        doc=to_doc_artifact(doc),
        registry=to_registry_artifact(registry, list(parameter_types)),
        plan=to_plan_artifact(execution),
        trace={"examples": trace_examples},
    )
