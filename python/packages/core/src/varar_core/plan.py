"""plan.py — port of typescript/packages/core/src/plan.ts.

Produces an ExecutionPlan from a Doc + Registry by matching step
expressions against every text-bearing block in each example, attaching
trailing tables / fenced code blocks, detecting header-bound tables, and
collecting diagnostics.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field, replace
from typing import Literal

from varar_core.ast import Block, Example, Fence, Image, SegmentOffset, Table, Doc
from varar_core.comparator import ComparatorRegistration, find_comparator
from varar_core.media_type import is_relative_file, media_type_of
from varar_core.cell_diff import RowCheck
from varar_core.diagnostics import (
    DEFAULT_DIAGNOSTIC_LEVELS,
    AmbiguousInput,
    Candidate,
    Diagnostic,
    DiagnosticLevels,
    ambiguous_anchor,
    ambiguous_match,
    error_fence_without_step,
    example_without_sensor,
    reference_cycle,
    reference_empty,
    reference_not_found,
    oath_without_examples,
    tag_attaches_to_nothing,
    tag_covers_no_example,
    tag_merges_into_example,
)
from varar_core.matcher import Hit, find_hits, resolve_hits
from varar_core.reference import (
    join_posix,
    OathWorkspace,
    Reference,
    reference_of,
    section_candidates,
    section_key,
    slugify,
)
from varar_core.registry import Registry, StepRegistration
from varar_core.sentences import block_offset, collapse_soft_breaks, split_sentences
from varar_core.span import (
    SourceIndex,
    Span,
    index,
    span_at,
    to_utf16_offset,
    utf16_len,
    utf16_slice,
)
from varar_core.step_index import StepIndex, create_step_index


# ---------------------------------------------------------------------------
# Public types
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class DocString:
    content: str
    content_type: str
    span: Span


@dataclass(frozen=True, slots=True)
class PlannedStep:
    text: str
    match_span: Span
    param_spans: tuple[Span, ...]
    step_def: StepRegistration
    args: tuple
    # Per-argument display formatters from the matched parameter types,
    # aligned with args. Presentation only — see param_diff.py.
    formats: tuple = ()
    # The text the param spans cover, sliced at plan time from the document the
    # step was written in. Consumers must use this rather than slicing the
    # running oath's source: a step spliced in by a reference block (ADR 0016)
    # has spans in a DIFFERENT document.
    param_texts: tuple[str, ...] = ()
    # Set only when this step was spliced in from another oath by a reference
    # block: the path of the document its spans belong to.
    doc_path: str | None = None
    data_table: Table | None = None
    doc_string: DocString | None = None
    # The image block after the step (ADR 0023): the last argument of the
    # handler, and for a sensor its last comparison slot.
    image: PlannedImage | None = None


@dataclass(frozen=True, slots=True)
class PlannedImage:
    target: str
    alt: str
    # The target as written: where a mismatch is anchored.
    span: Span
    # The file, from the workspace root: the target resolved against the oath.
    # The root is the directory ``varar.config.json`` is in. A path that starts
    # with ``../`` climbs out of it, which fails the step when it runs. None
    # when the target is not a relative file — the step then fails too.
    path: str | None = None
    # None when the extension does not say: the step fails when it runs.
    media_type: str | None = None
    title: str | None = None
    # The project's comparator for ``media_type``, resolved here like a step's
    # definition is. None when the project registered none for it.
    comparator: ComparatorRegistration | None = None


@dataclass(frozen=True, slots=True)
class HeaderBinding:
    """Describes the binding paragraph shared by all rows of a header-bound table."""

    match_span: Span
    param_spans: tuple[Span, ...]
    step_def: StepRegistration


# RowCheck is imported from cell_diff (single canonical definition, matching
# the shared module layout where RowCheck lives only in cell_diff).


@dataclass(frozen=True, slots=True)
class PlannedExample:
    # What a report shows (ADR 0017): the innermost heading, `heading › first
    # sentence` when several examples share it, numbered when still equal.
    # Presentation only — never an identity.
    name: str
    # The example's identity: its first paragraph's normalised text (see
    # derive_example_key). Stable under heading edits and renumbering.
    key: str
    # Heading texts above this example, outer→inner.
    scope_stack: tuple[str, ...]
    span: Span
    steps: tuple[PlannedStep, ...]
    # The example's tags (ADR 0020): those of the paragraphs it is made of, of
    # the sections enclosing it and of the oath — sorted, de-duplicated. Not
    # part of its name or key: adding or removing a tag is never drift.
    tags: tuple[str, ...] = ()
    header_binding: HeaderBinding | None = None
    row_checks: tuple[RowCheck, ...] | None = None
    expected_outcome: Literal["fail"] | None = None
    expected_error_message: str | None = None


@dataclass(frozen=True, slots=True)
class ExecutionPlan:
    doc: Doc
    examples: tuple[PlannedExample, ...]
    diagnostics: tuple[Diagnostic, ...]
    # The spans of the candidate paragraphs left out because a reference block
    # consumes the section they sit in (ADR 0016) — from this document or
    # another. They run where they are referenced, not here, so drift treats
    # them as neither live nor drifted (#117).
    consumed: tuple[Span, ...]


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class _PlanContext:
    """What one ``plan`` call derives once and every candidate then shares: the
    index that narrows which steps a sentence is tried against, and a source
    index per document spans are taken from — the planned one, plus any a
    reference block reaches into. Deriving either per sentence or per span is
    what made planning cost sentences × steps and spans × document length
    (varar-dev/varar#130).

    ``source_indexes`` is a cache filled as documents are first asked for,
    keyed by identity: it lives only as long as the ``plan`` call.
    """

    registry: Registry
    step_index: StepIndex
    source_indexes: dict[int, tuple[Doc, SourceIndex]] = field(default_factory=dict)

    @staticmethod
    def for_registry(registry: Registry) -> _PlanContext:
        return _PlanContext(registry=registry, step_index=create_step_index(registry.steps))

    def index_of(self, doc: Doc) -> SourceIndex:
        """The span index of *doc*'s source, built the first time it is asked for."""
        cached = self.source_indexes.get(id(doc))
        if cached is None:
            # The doc is kept alongside so its id cannot be reused meanwhile.
            cached = (doc, index(doc.source))
            self.source_indexes[id(doc)] = cached
        return cached[1]


def _lift_segment_offset(
    segment_map: tuple[SegmentOffset, ...],
    text_offset: int,
) -> int:
    """Mirror liftSegmentOffset from plan.ts.

    Walk segment_map to find the best entry whose text_offset <= the given
    text_offset, then map source_offset + delta back to a source offset.
    """
    best: SegmentOffset | None = segment_map[0] if segment_map else None
    for entry in segment_map:
        if entry.text_offset <= text_offset:
            best = entry
    if best is None:
        raise ValueError("empty segment_map")
    return best.source_offset + (text_offset - best.text_offset)


def _lift_span(source_index: SourceIndex, block: Block, block_start: int, block_end: int) -> Span:
    """Mirror liftSpan from plan.ts.

    Maps a UTF-16 [block_start, block_end) offset range within the block's
    text back to a source-document Span.  Only paragraph / list_item /
    blockquote blocks carry a segment_map; for other block kinds the block's
    own span is returned unchanged.
    """
    if block.kind not in ("paragraph", "list_item", "blockquote"):
        return block.span  # type: ignore[return-value]
    segment_map: tuple[SegmentOffset, ...] = block.segment_map  # type: ignore[union-attr]
    start_src = _lift_segment_offset(segment_map, block_start)
    end_src = _lift_segment_offset(segment_map, block_end)
    return span_at(source_index, start_src, end_src)


# ---------------------------------------------------------------------------
# Block-level planning
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class _Ambiguity:
    match_start: int
    match_end: int
    candidates: tuple[Hit, ...]


@dataclass(frozen=True, slots=True)
class _BlockPlan:
    steps: tuple[Hit, ...]
    ambiguities: tuple[_Ambiguity, ...]


def _plan_block(text: str, ctx: _PlanContext) -> _BlockPlan:
    """Mirror planBlock from plan.ts.

    Splits *text* into sentences, runs find_hits + resolve_hits on each, and
    adjusts the offsets back to block-text positions.
    """
    all_steps: list[Hit] = []
    all_ambiguities: list[_Ambiguity] = []

    for sentence in split_sentences(text):
        hits = find_hits(sentence.text, ctx.registry, ctx.step_index)
        # Adjust hit offsets from sentence-relative to block-text-relative.
        adjusted: list[Hit] = []
        for h in hits:
            adjusted.append(
                Hit(
                    expression=h.expression,
                    step_def=h.step_def,
                    match_start=block_offset(sentence, h.match_start),
                    match_end=block_offset(sentence, h.match_end),
                    args=h.args,
                    param_spans=tuple(
                        type(p)(
                            start=block_offset(sentence, p.start),
                            end=block_offset(sentence, p.end),
                        )
                        for p in h.param_spans
                    ),
                    formats=h.formats,
                )
            )
        resolved = resolve_hits(tuple(adjusted))
        if resolved.kind == "ambiguous":
            for c in resolved.collisions:
                all_ambiguities.append(
                    _Ambiguity(
                        match_start=c.match_start,
                        match_end=c.match_end,
                        candidates=c.candidates,
                    )
                )
        elif resolved.steps:
            all_steps.extend(resolved.steps)

    return _BlockPlan(steps=tuple(all_steps), ambiguities=tuple(all_ambiguities))


# ---------------------------------------------------------------------------
# Header-bound table detection
# ---------------------------------------------------------------------------


def _word_offset(haystack: str, word: str) -> int:
    """Return the start index of *word* as a whole word in *haystack*, or -1.

    Mirror wordOffset from plan.ts — case-sensitive, whole-word match using
    Unicode letter/number/underscore boundaries.
    """
    escaped = re.escape(word)
    m = re.search(
        r"(?<![^\W_])" + escaped + r"(?![^\W_])",
        haystack,
        re.UNICODE,
    )
    return m.start() if m else -1


def _detect_header_bound(
    ex: Example,
    steps_by_block: dict[int, list[PlannedStep]],
    source_index: SourceIndex,
) -> tuple[Table, PlannedStep, tuple[Span, ...]] | None:
    """Mirror detectHeaderBound from plan.ts.

    Scans the example body for a table whose every header cell name appears
    (case-sensitive, whole word) in the block immediately above it, and that
    block has planned steps.  Returns (table, last_step, header_spans) or None.
    """
    body = ex.body
    for idx in range(1, len(body)):
        here = body[idx]
        if here.kind != "table":
            continue
        above = body[idx - 1]
        if above.kind not in ("paragraph", "list_item", "blockquote"):
            continue
        steps = steps_by_block.get(idx - 1)
        if not steps:
            continue
        table: Table = here  # type: ignore[assignment]
        assert table.header is not None
        header_cells = table.header.cells
        offsets = [_word_offset(above.text, cell) for cell in header_cells]  # type: ignore[union-attr]
        if any(o < 0 for o in offsets):
            continue
        # Convert code-point offsets from _word_offset to UTF-16 offsets
        # (m.start() is a code-point index; _lift_span expects UTF-16 code units).
        utf16_offsets = [to_utf16_offset(above.text, o) for o in offsets]  # type: ignore[union-attr]
        header_spans = tuple(
            _lift_span(
                source_index, above, utf16_offsets[i], utf16_offsets[i] + utf16_len(header_cells[i])
            )  # type: ignore[arg-type]
            for i in range(len(header_cells))
        )
        return table, steps[-1], header_spans
    return None


# ---------------------------------------------------------------------------
# Derive example key and name
# ---------------------------------------------------------------------------


def derive_example_key(body: tuple[Block, ...]) -> str:
    """Mirror deriveExampleKey from plan.ts."""
    primary = next(
        (b for b in body if b.kind in ("paragraph", "list_item", "blockquote")),
        None,
    )
    if primary is None:
        return ""
    # The entire paragraph is the key — an example is often a paragraph where
    # only some sentences match steps, and the narration around them is part of
    # what identifies it. Hard line breaks inside the paragraph collapse to
    # single spaces (a key must be one line: varar.lock stores one per line),
    # and a single trailing . ! ? is stripped (embedded terminators are left
    # alone).
    key = re.sub(r"\s+", " ", primary.text).strip()  # type: ignore[union-attr]
    return re.sub(r"[.!?]$", "", key)


def _name_examples(examples: tuple[PlannedExample, ...]) -> tuple[PlannedExample, ...]:
    """ADR 0017 §1. Name every example of one oath, in document order.

    A header-bound row keeps its cell name. Any other example is named by its
    innermost heading when it is the only example under that heading chain, by
    ``heading › first sentence`` when it shares the chain, and by its first
    sentence when no heading encloses it. Names still equal after that get
    `` (2)``, `` (3)`` … in document order.
    """
    sharing: dict[tuple[str, ...], int] = {}
    for ex in examples:
        if ex.header_binding is None:
            sharing[ex.scope_stack] = sharing.get(ex.scope_stack, 0) + 1
    seen: dict[str, int] = {}
    named: list[PlannedExample] = []
    for ex in examples:
        base = (
            ex.name
            if ex.header_binding is not None
            else _base_name(ex, sharing.get(ex.scope_stack, 0))
        )
        n = seen.get(base, 0) + 1
        seen[base] = n
        named.append(replace(ex, name=base if n == 1 else f"{base} ({n})"))
    return tuple(named)


def _base_name(ex: PlannedExample, sharing_chain: int) -> str:
    if not ex.scope_stack:
        return _first_sentence(ex.key)
    heading = ex.scope_stack[-1]
    return f"{heading} › {_first_sentence(ex.key)}" if sharing_chain > 1 else heading


def _first_sentence(key: str) -> str:
    """The first sentence of an example's key, split as steps are, without its
    terminator."""
    sentences = split_sentences(key)
    first = sentences[0].text if sentences else key
    return re.sub(r"[.!?]$", "", first)


# ---------------------------------------------------------------------------
# Main entry point
# ---------------------------------------------------------------------------


# ---------------------------------------------------------------------------
# Candidate units and merged-example builders (ADR 0012)
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class _HeaderBoundUnit:
    """A standalone header-bound candidate — one PlannedExample per data row."""

    rows: tuple[PlannedExample, ...]


@dataclass(frozen=True, slots=True)
class _ReferenceUnit:
    """A reference block: its whole text is a link to an oath section, whose
    steps are spliced in here (ADR 0016). Never prose, so it does not close the
    open example."""

    reference: Reference
    preceded_by_delimiter: bool
    # The referring document's own heading chain and the block's own span: an
    # example this reference opens belongs here, not to the section.
    scope_stack: tuple[str, ...]
    span: Span
    tags: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class _StepsUnit:
    """A single candidate paragraph, planned in isolation."""

    matched: bool
    preceded_by_delimiter: bool
    key: str
    scope_stack: tuple[str, ...]
    span: Span
    steps: tuple[PlannedStep, ...]
    tags: tuple[str, ...] = ()
    expected_outcome: Literal["fail"] | None = None
    expected_error_message: str | None = None
    # The candidate is a list item: the next item of the list joins it.
    list_item: bool = False
    # A table or doc string follows the candidate's text: the next matching
    # candidate joins it.
    attached: bool = False


_CandidateUnit = _HeaderBoundUnit | _StepsUnit | _ReferenceUnit


@dataclass(slots=True)
class _MergedExample:
    """A step-bearing candidate accumulating adjacent matching candidates into
    one example while no delimiter separates them."""

    key: str
    scope_stack: tuple[str, ...]
    start_offset: int
    end_offset: int
    steps: list[PlannedStep]
    tags: tuple[str, ...] = ()
    expected_outcome: Literal["fail"] | None = None
    expected_error_message: str | None = None
    # True while the key came from a spliced (referenced) paragraph and is
    # waiting to be replaced by the example's own first matching paragraph.
    key_from_reference: bool = False


def _union(a: tuple[str, ...], b: tuple[str, ...]) -> tuple[str, ...]:
    return tuple(sorted(set(a) | set(b)))


def _start_merged(unit: _StepsUnit) -> _MergedExample:
    return _MergedExample(
        key=unit.key,
        scope_stack=unit.scope_stack,
        start_offset=unit.span.start_offset,
        end_offset=unit.span.end_offset,
        steps=list(unit.steps),
        tags=unit.tags,
        expected_outcome=unit.expected_outcome,
        expected_error_message=unit.expected_error_message,
    )


def _merge_into(open_ex: _MergedExample, unit: _StepsUnit, from_reference: bool = False) -> None:
    if open_ex.key_from_reference and not from_reference:
        open_ex.key = unit.key
        open_ex.scope_stack = unit.scope_stack
        open_ex.key_from_reference = False
    open_ex.end_offset = unit.span.end_offset
    open_ex.steps.extend(unit.steps)
    # A spliced paragraph's tags belong to the section it was written in.
    if not from_reference:
        open_ex.tags = _union(open_ex.tags, unit.tags)
    # Any error fence in a merged part marks the whole example expected-to-fail;
    # keep the first message we see.
    if unit.expected_outcome == "fail":
        open_ex.expected_outcome = "fail"
        if open_ex.expected_error_message is None and unit.expected_error_message is not None:
            open_ex.expected_error_message = unit.expected_error_message


def _finish_merged(open_ex: _MergedExample, source_index: SourceIndex) -> PlannedExample:
    span = span_at(source_index, open_ex.start_offset, open_ex.end_offset)
    return PlannedExample(
        # Named once the whole oath is planned (_name_examples).
        name=open_ex.key,
        key=open_ex.key,
        scope_stack=open_ex.scope_stack,
        span=span,
        steps=tuple(open_ex.steps),
        tags=open_ex.tags,
        expected_outcome=open_ex.expected_outcome,
        expected_error_message=open_ex.expected_error_message,
    )


def plan(
    doc: Doc,
    registry: Registry,
    workspace: OathWorkspace,
    # The level of each configurable diagnostic: varar.config.json's
    # `diagnostics`. A code left out has its default level.
    levels: DiagnosticLevels | None = None,
) -> ExecutionPlan:
    """Mirror plan() from plan.ts.

    Phase 1 plans each candidate paragraph independently into a "unit"; phase 2
    groups adjacent matching candidates into examples using each candidate's
    `preceded_by_delimiter` flag plus whether it matched a step. See ADR 0012.
    """
    diagnostics: list[Diagnostic] = []
    ctx = _PlanContext.for_registry(registry)

    # A section another oath references stops being a standalone example: it
    # runs where it is referenced, not here (ADR 0016).
    def consumed(ex: Example) -> bool:
        if section_key(doc.path, "") in workspace.referenced:
            return True
        return any(
            section_key(doc.path, slugify(h)) in workspace.referenced for h in ex.scope_stack
        )

    # Phase 1: plan each candidate paragraph independently into a "unit".
    # Each unit is paired with its candidate's index in doc.examples.
    units = [
        (_plan_candidate(ex, doc, ctx, diagnostics), index_)
        for index_, ex in enumerate(doc.examples)
        if not consumed(ex)
    ]

    # ADR 0020: the candidates a tag comment sits directly above, and that
    # comment's span, to report a tag that ends up tagging nothing or merging
    # into the example before it.
    tagged_by: dict[int, Span] = {}
    for c in doc.tag_comments:
        if c.target == "nothing":
            diagnostics.append(tag_attaches_to_nothing(c.span))
        if c.target == "example" and c.example is not None:
            tagged_by[c.example] = c.span

    # Phase 2: group adjacent candidates into examples. A matching candidate
    # starts a new example, unless the candidate before it leaves the example
    # open (ADR 0022): one that ends with a table or doc string, a reference
    # block, or a list item when this one is a list item too. A reference block
    # itself always joins the open example. A heading or `---` between two
    # candidates always starts a new one. A non-matching candidate (prose) is a
    # delimiter: it closes the open example and is dropped. A header-bound table
    # candidate is standalone — it already emits one example per row.
    examples: list[PlannedExample] = []
    open_ex: _MergedExample | None = None
    # What the last candidate of the open example lets join it: "any" matching
    # candidate, only a "list" item, or "none".
    carry = "none"

    def flush() -> None:
        nonlocal open_ex, carry
        if open_ex is not None:
            examples.append(_finish_merged(open_ex, ctx.index_of(doc)))
        open_ex = None
        carry = "none"

    def joins(unit: _StepsUnit) -> bool:
        return (
            open_ex is not None
            and not unit.preceded_by_delimiter
            and (carry == "any" or (carry == "list" and unit.list_item))
        )

    for unit, unit_index in units:
        tag_comment = tagged_by.get(unit_index)
        if isinstance(unit, _HeaderBoundUnit):
            flush()
            examples.extend(unit.rows)
            continue
        if isinstance(unit, _ReferenceUnit):
            # Splice the referenced section's steps in at this position. Only
            # the reference block itself is subject to the delimiter rule;
            # everything it splices in belongs to the same sequence, so a
            # section of several paragraphs stays one example.
            resolved = _resolve_reference(unit, doc, ctx, workspace, diagnostics, ())
            for i, spliced in enumerate(resolved):
                current: _MergedExample
                if open_ex is not None and (i > 0 or not unit.preceded_by_delimiter):
                    _merge_into(open_ex, spliced, from_reference=True)
                    if i == 0:
                        # The reference block's own tags join the open example.
                        open_ex.tags = _union(open_ex.tags, unit.tags)
                        if tag_comment is not None:
                            diagnostics.append(tag_merges_into_example(tag_comment))
                    current = open_ex
                else:
                    flush()
                    current = _start_merged(spliced)
                    # An example that OPENS with a reference is keyed by its own
                    # first matching paragraph, not by the section it pulls in —
                    # and it sits under THIS document's headings, not the
                    # section's.
                    current.key_from_reference = True
                    current.scope_stack = unit.scope_stack
                    current.start_offset = unit.span.start_offset
                    # A referenced section lends its steps, not its tags.
                    current.tags = unit.tags
                    open_ex = current
                # A spliced unit's span is in the referenced document; the
                # example's span is in this one. It ends at the reference block
                # until a later paragraph of the example's own extends it.
                current.end_offset = unit.span.end_offset
            # An example goes on after a reference block, whatever it spliced in.
            if open_ex is not None:
                carry = "any"
            continue
        if not unit.matched:
            # Prose paragraph — a delimiter. Drop it and end the open example.
            # A tag comment above it tags nothing.
            if tag_comment is not None:
                diagnostics.append(tag_attaches_to_nothing(tag_comment))
            flush()
            continue
        if open_ex is not None and joins(unit):
            _merge_into(open_ex, unit)
            if tag_comment is not None:
                diagnostics.append(tag_merges_into_example(tag_comment))
        else:
            flush()
            open_ex = _start_merged(unit)
        carry = "any" if unit.attached else "list" if unit.list_item else "none"
    flush()

    # A tag comment above a heading tags a section; one that covers no example
    # tags nothing (#220). A section a reference consumes runs where it is
    # referenced, so its candidates still count as covered.
    starts = [ex.span.start_offset for ex in examples] + [
        ex.span.start_offset for ex in doc.examples if consumed(ex)
    ]
    for c in doc.tag_comments:
        if c.target != "section":
            continue
        start, end = _section_range(doc, c.span.end_offset)
        if not any(start <= offset and (end is None or offset < end) for offset in starts):
            diagnostics.append(tag_covers_no_example(c.span))

    # A table or fence that doesn't attach to a step is just Markdown content,
    # not a mistake — it produces no diagnostic.

    # An oath in which nothing runs (#220), unless a reference runs its
    # paragraphs elsewhere or an error above already says why.
    if (
        not examples
        and not any(consumed(ex) for ex in doc.examples)
        and not any(d.severity == "error" for d in diagnostics)
    ):
        diagnostics.append(oath_without_examples(_anchor_span(doc)))

    diagnostics.extend(_examples_without_sensor(examples, diagnostics, levels or {}))

    return ExecutionPlan(
        doc=doc,
        examples=_name_examples(tuple(examples)),
        diagnostics=tuple(diagnostics),
        consumed=tuple(ex.span for ex in doc.examples if consumed(ex)),
    )


def _examples_without_sensor(
    examples: list[PlannedExample],
    diagnostics: list[Diagnostic],
    levels: DiagnosticLevels,
) -> list[Diagnostic]:
    """Every example in which each step is a stimulus (#220), at the configured
    level. Not reported for an expected-to-fail example, whose failure is the
    outcome, or while the oath has an error: an ambiguous sentence is not
    planned, and it may be the sensor. A step with no role settles nothing, so
    an example holding one is left alone. The rows of a header-bound table share
    one diagnostic, at their binding paragraph."""
    code = "example-without-sensor"
    level = levels.get(code, DEFAULT_DIAGNOSTIC_LEVELS[code])
    if level == "off" or any(d.severity == "error" for d in diagnostics):
        return []
    out: list[Diagnostic] = []
    seen: set[int] = set()
    for ex in examples:
        if ex.expected_outcome == "fail":
            continue
        if not all(step.step_def.kind == "stimulus" for step in ex.steps):
            continue
        span = ex.header_binding.match_span if ex.header_binding is not None else ex.span
        if span.start_offset in seen:
            continue
        seen.add(span.start_offset)
        out.append(example_without_sensor(span, "error" if level == "error" else "warning"))
    return out


def _section_range(doc: Doc, offset: int) -> tuple[int, int | None]:
    """The offsets a section spans: from the first heading at or after `offset`
    to the next heading of the same or a higher level, or (None) the end of the
    document."""
    for i, heading in enumerate(doc.headings):
        if heading.span.start_offset < offset:
            continue
        for later in doc.headings[i + 1 :]:
            if later.level <= heading.level:
                return heading.span.start_offset, later.span.start_offset
        return heading.span.start_offset, None
    return offset, offset


def _anchor_span(doc: Doc) -> Span:
    """Where a diagnostic about the whole oath points: its first heading, else
    its first paragraph, else the start of the file."""
    if doc.headings:
        return doc.headings[0].span
    if doc.examples:
        return doc.examples[0].span
    return Span(start_offset=0, end_offset=0, start_line=1, start_col=1, end_line=1, end_col=1)


def _resolve_reference(
    unit: _ReferenceUnit,
    from_doc: Doc,
    ctx: _PlanContext,
    workspace: OathWorkspace,
    diagnostics: list[Diagnostic],
    chain: tuple[str, ...],
) -> tuple[_StepsUnit, ...]:
    """Resolve one reference block into the step-bearing units of the section it
    names, recursively: a referenced section may itself contain reference
    blocks, to any depth (ADR 0016 leaves depth to the author's judgement).
    *chain* carries the sections currently being resolved so a repeat is
    reported as a cycle instead of recursing forever."""
    ref = unit.reference
    key = section_key(ref.path, ref.slug)
    if key in chain:
        diagnostics.append(reference_cycle(chain + (key,), unit.span))
        return ()
    # A same-file reference resolves against the document being planned, which
    # is not necessarily in the workspace (a caller may plan one in isolation).
    target = from_doc if ref.path == from_doc.path else workspace.docs.get(ref.path)
    if target is None:
        diagnostics.append(reference_not_found(ref.text, ref.path, unit.span))
        return ()
    # An anchor that names two headings could mean either section: refuse to
    # guess. A whole-file reference has no anchor, so it is never ambiguous.
    if ref.slug != "":
        named = tuple(h for h in target.headings if slugify(h.text) == ref.slug)
        if len(named) > 1:
            diagnostics.append(
                ambiguous_anchor(
                    ref.text,
                    ref.path,
                    ref.slug,
                    tuple(h.span.start_line for h in named),  # type: ignore[union-attr]
                    unit.span,
                )
            )
            return ()
    out: list[_StepsUnit] = []
    for candidate in section_candidates(target, ref.slug):
        planned = _plan_candidate(candidate, target, ctx, diagnostics)
        if isinstance(planned, _ReferenceUnit):
            out.extend(
                _resolve_reference(planned, target, ctx, workspace, diagnostics, chain + (key,))
            )
            continue
        # A header-bound table produces one example per row, which a spliced
        # step list cannot express; an `error` fence declares an outcome for an
        # example, not for a reusable fragment. Both are left out.
        if not isinstance(planned, _StepsUnit) or not planned.matched:
            continue
        out.append(_tag_with_doc(planned, target.path, from_doc.path))
    if not out:
        diagnostics.append(reference_empty(ref.text, ref.path, ref.slug, unit.span))
    return tuple(out)


def _tag_with_doc(unit: _StepsUnit, doc_path: str, host_path: str) -> _StepsUnit:
    """Carry the source document's identity on every spliced step, so a failure
    in a referenced section reports spans against the file they were written in
    rather than the file being run."""
    if doc_path == host_path:
        return unit
    return replace(
        unit,
        steps=tuple(replace(step, doc_path=doc_path) for step in unit.steps),
    )


def _plan_candidate(
    ex: Example,
    doc: Doc,
    ctx: _PlanContext,
    diagnostics: list[Diagnostic],
) -> _CandidateUnit:
    """Plan a single candidate paragraph (plus its attached tables/fences) in
    isolation. Emits ambiguity / error-fence diagnostics into *diagnostics*."""
    # A block whose whole text is a link to an oath section is a reference, not
    # content: never matched against step definitions, and never prose.
    primary = ex.body[0] if ex.body else None
    primary_text = getattr(primary, "text", None)
    if primary_text is not None:
        ref = reference_of(primary_text, doc.path)
        if ref is not None:
            return _ReferenceUnit(
                reference=ref,
                preceded_by_delimiter=ex.preceded_by_delimiter,
                scope_stack=ex.scope_stack,
                span=ex.span,
                tags=ex.tags,
            )

    had_ambiguous = False
    source_index = ctx.index_of(doc)

    # ------------------------------------------------------------------
    # Pass 1: plan each text-bearing block, collect steps by block index.
    # ------------------------------------------------------------------
    steps_by_block: dict[int, list[PlannedStep]] = {}

    for idx, block in enumerate(ex.body):
        if block.kind not in ("paragraph", "list_item", "blockquote"):
            continue
        result = _plan_block(block.text, ctx)  # type: ignore[union-attr]

        for collision in result.ambiguities:
            span = _lift_span(
                source_index,
                block,
                collision.match_start,
                collision.match_end,
            )
            diagnostics.append(
                ambiguous_match(
                    AmbiguousInput(
                        text=collapse_soft_breaks(
                            utf16_slice(block.text, collision.match_start, collision.match_end)  # type: ignore[union-attr]
                        ),
                        span=span,
                        candidates=tuple(
                            Candidate(
                                expression=c.expression,
                                source_file=c.step_def.expression_source_file,
                                source_line=c.step_def.expression_source_line,
                            )
                            for c in collision.candidates
                        ),
                    )
                )
            )
            had_ambiguous = True

        if not had_ambiguous and result.steps:
            block_steps: list[PlannedStep] = [
                PlannedStep(
                    text=collapse_soft_breaks(
                        utf16_slice(block.text, hit.match_start, hit.match_end)  # type: ignore[union-attr]
                    ),
                    match_span=_lift_span(
                        source_index, block, hit.match_start, hit.match_end
                    ),
                    param_spans=tuple(
                        _lift_span(source_index, block, p.start, p.end) for p in hit.param_spans
                    ),
                    param_texts=tuple(
                        collapse_soft_breaks(utf16_slice(block.text, p.start, p.end))  # type: ignore[union-attr]
                        for p in hit.param_spans
                    ),
                    step_def=hit.step_def,
                    args=hit.args,
                    formats=hit.formats,
                )
                for hit in result.steps
            ]
            steps_by_block[idx] = block_steps

    # ------------------------------------------------------------------
    # Header-bound table detection
    # ------------------------------------------------------------------
    bound = _detect_header_bound(ex, steps_by_block, source_index) if not had_ambiguous else None

    if bound is not None:
        table, binding_step, header_spans = bound
        header_binding = HeaderBinding(
            match_span=binding_step.match_span,
            param_spans=header_spans,
            step_def=binding_step.step_def,
        )
        assert table.header is not None
        rows: list[PlannedExample] = []
        for row in table.rows:
            row_object: dict[str, str] = {}
            for i, cell_name in enumerate(table.header.cells):
                row_object[cell_name] = row.cells[i] if i < len(row.cells) else ""
            row_step = replace(
                binding_step,
                match_span=row.span,  # type: ignore[arg-type]
                args=(*binding_step.args, row_object),
            )
            row_checks = tuple(
                RowCheck(
                    column=cell_name,
                    value=row.cells[i] if i < len(row.cells) else "",
                    span=(
                        row.cell_spans[i] if i < len(row.cell_spans) else row.span  # type: ignore[arg-type]
                    ),
                )
                for i, cell_name in enumerate(table.header.cells)
            )
            cells = " / ".join(row.cells)
            rows.append(
                PlannedExample(
                    name=cells,
                    key=cells,
                    scope_stack=(*ex.scope_stack, binding_step.text),
                    span=row.span,  # type: ignore[arg-type]
                    steps=(row_step,),
                    # Every row carries its binding paragraph's tags.
                    tags=ex.tags,
                    header_binding=header_binding,
                    row_checks=row_checks,
                )
            )
        return _HeaderBoundUnit(rows=tuple(rows))

    # ------------------------------------------------------------------
    # Error fence detection
    # ------------------------------------------------------------------
    error_fence: Fence | None = next(
        (b for b in ex.body if b.kind == "fence" and b.info == "error"),  # type: ignore[union-attr]
        None,
    )

    # ------------------------------------------------------------------
    # Pass 2: attach trailing table / fence / image to the last step in a block.
    # ------------------------------------------------------------------
    attachments: dict[
        int,
        tuple[Table | None, DocString | None],
    ] = {}
    images: dict[int, PlannedImage] = {}

    for idx in range(1, len(ex.body)):
        here = ex.body[idx]
        if here.kind == "table" and (idx - 1) in steps_by_block:
            prev_data, prev_doc = attachments.get(idx - 1, (None, None))
            attachments[idx - 1] = (here, prev_doc)  # type: ignore[assignment]
        elif (
            here.kind == "fence"
            and here.info != "error"  # type: ignore[union-attr]
            and (idx - 1) in steps_by_block
        ):
            fence: Fence = here  # type: ignore[assignment]
            prev_data, prev_doc = attachments.get(idx - 1, (None, None))
            attachments[idx - 1] = (
                prev_data,
                DocString(
                    content=fence.body,
                    content_type=fence.info,
                    span=fence.body_span,  # type: ignore[arg-type]
                ),
            )
        elif here.kind == "image" and (idx - 1) in steps_by_block:
            image: Image = here  # type: ignore[assignment]
            media_type = media_type_of(image.target)
            images[idx - 1] = PlannedImage(
                target=image.target,
                alt=image.alt,
                span=image.target_span,  # type: ignore[arg-type]
                path=(
                    join_posix(_dirname_of(doc.path), image.target)
                    if is_relative_file(image.target)
                    else None
                ),
                media_type=media_type,
                title=image.title,
                comparator=(
                    None
                    if media_type is None
                    else find_comparator(ctx.registry.comparators, media_type)
                ),
            )

    # ------------------------------------------------------------------
    # Pass 3: rebuild the final step list, applying attachments.
    # ------------------------------------------------------------------
    final_steps: list[PlannedStep] = []
    for idx in range(len(ex.body)):
        block_steps = steps_by_block.get(idx, [])
        attach = attachments.get(idx)
        planned_image = images.get(idx)
        for s_idx, step in enumerate(block_steps):
            if s_idx == len(block_steps) - 1 and (attach is not None or planned_image is not None):
                data_table, doc_string = attach if attach is not None else (None, None)
                final_steps.append(
                    replace(
                        step,
                        data_table=data_table,
                        doc_string=doc_string,
                        image=planned_image,
                    )
                )
            else:
                final_steps.append(step)

    runnable_steps: tuple[PlannedStep, ...] = () if had_ambiguous else tuple(final_steps)

    # An `error` fence without a runnable step is an author mistake.
    if error_fence is not None and not runnable_steps:
        diagnostics.append(error_fence_without_step(error_fence.span))  # type: ignore[arg-type]

    # Build expected-outcome fields.
    expected_outcome: Literal["fail"] | None = None
    expected_error_message: str | None = None
    if error_fence is not None:
        expected_outcome = "fail"
        msg = error_fence.body.strip()
        if msg:
            expected_error_message = msg

    return _StepsUnit(
        matched=len(runnable_steps) > 0,
        preceded_by_delimiter=ex.preceded_by_delimiter,
        key=derive_example_key(ex.body),
        scope_stack=ex.scope_stack,
        span=ex.span,  # type: ignore[arg-type]
        steps=runnable_steps,
        tags=ex.tags,
        expected_outcome=expected_outcome,
        expected_error_message=expected_error_message,
        list_item=bool(ex.body) and ex.body[0].kind == "list_item",
        attached=len(ex.body) > 1,
    )


def _dirname_of(oath_path: str) -> str:
    slash = oath_path.rfind("/")
    return "" if slash == -1 else oath_path[:slash]
