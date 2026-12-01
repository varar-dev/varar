"""Matcher — port of typescript/packages/core/src/matcher.ts.

Public API
----------
find_hits(sentence, registry, index=None)  -> tuple[Hit, ...]
resolve_hits(hits)             -> ResolvedSteps

ResolvedSteps is a frozen dataclass with:
    kind        : Literal["ok", "ambiguous"]
    steps       : tuple[Hit, ...]          (non-empty when kind == "ok")
    collisions  : tuple[AmbiguityCollision, ...]  (non-empty when kind == "ambiguous")

Downstream (Task 13) should branch on ``result.kind``.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Literal

from varar_core.registry import Registry, StepRegistration
from varar_core.span import to_utf16_offset
from varar_core.step_index import StepIndex, candidate_steps

if TYPE_CHECKING:
    pass


# ---------------------------------------------------------------------------
# Data types (frozen, immutable — project constraint)
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class ParamSpan:
    """UTF-16 start/end of one captured parameter within the sentence."""

    start: int
    end: int


@dataclass(frozen=True, slots=True)
class Hit:
    """One successful expression match inside a sentence."""

    expression: str
    step_def: StepRegistration
    match_start: int  # UTF-16 offset in sentence
    match_end: int  # UTF-16 offset in sentence
    args: tuple  # matched argument values (typed by their ParameterType)
    param_spans: tuple[ParamSpan, ...]  # UTF-16 spans per captured parameter
    # Each captured argument's parameter-type display formatter (or None),
    # aligned 1:1 with args. Resolved here because only the matcher sees
    # which parameter type produced each argument.
    formats: tuple = ()


@dataclass(frozen=True, slots=True)
class AmbiguityCollision:
    """Two or more hits that start at the same position and have equal length."""

    match_start: int
    match_end: int
    candidates: tuple[Hit, ...]


@dataclass(frozen=True, slots=True)
class ResolvedSteps:
    """Tagged result of resolve_hits.

    ``kind == "ok"``        → ``steps`` holds the greedy non-overlapping selection.
    ``kind == "ambiguous"`` → ``collisions`` holds the ambiguity groups.
    """

    kind: Literal["ok", "ambiguous"]
    steps: tuple[Hit, ...] = field(default_factory=tuple)
    collisions: tuple[AmbiguityCollision, ...] = field(default_factory=tuple)


# ---------------------------------------------------------------------------
# find_hits
# ---------------------------------------------------------------------------


def find_hits(
    sentence: str, registry: Registry, index: StepIndex | None = None
) -> tuple[Hit, ...]:
    """Return every expression match found anywhere in *sentence*, in
    registration order.

    *index* (a StepIndex) only narrows which steps are tried and never changes
    the answer: without one, every step is tried. A caller matching many
    sentences against one registry builds it once with ``create_step_index``.

    Mirrors ``findHits`` in matcher.ts exactly:
    * For each step, scan with its un-anchored pattern (compiled once, at
      registration).
    * Delegate to ``step.compiled.match(matched_text)`` for argument values
      and group offsets (which are code-point offsets within the matched text).
    * Convert all offsets to UTF-16 before building ``Hit``/``ParamSpan``.
    """
    hits: list[Hit] = []
    steps = registry.steps
    positions = (
        range(len(steps)) if index is None else candidate_steps(index, steps, sentence)
    )
    for position in positions:
        step = steps[position]
        pattern = step.scan.pattern
        pos = 0
        while pos <= len(sentence):
            m = pattern.search(sentence, pos)
            if m is None:
                break

            matched_text = m.group(0)

            # Delegate argument extraction to cucumber-expressions.
            # match() expects the full matched text (anchored internally).
            arguments = step.compiled.match(matched_text)

            # Build args tuple
            args: tuple = tuple(arg.value for arg in (arguments or []))
            formats: tuple = tuple(
                registry.formats.get(arg.parameter_type.name)
                for arg in (arguments or [])
            )

            # Build param_spans — convert code-point group offsets to UTF-16.
            param_spans: list[ParamSpan] = []
            for arg in arguments or []:
                g = arg.group
                gs = g.start
                ge = g.end
                if isinstance(gs, int) and isinstance(ge, int):
                    # group.start / group.end are cp offsets within matched_text.
                    # Add m.start() to get absolute cp index in sentence, then
                    # convert to UTF-16.
                    abs_cp_start = m.start() + gs
                    abs_cp_end = m.start() + ge
                    param_spans.append(
                        ParamSpan(
                            start=to_utf16_offset(sentence, abs_cp_start),
                            end=to_utf16_offset(sentence, abs_cp_end),
                        )
                    )

            hits.append(
                Hit(
                    expression=step.expression,
                    step_def=step,
                    match_start=to_utf16_offset(sentence, m.start()),
                    match_end=to_utf16_offset(sentence, m.end()),
                    args=args,
                    param_spans=tuple(param_spans),
                    formats=formats,
                )
            )

            # Advance: if the match was empty, step one character (mirrors
            # the JS `if (m[0].length === 0) re.lastIndex++` guard).
            if len(matched_text) == 0:
                pos = m.start() + 1
            else:
                pos = m.end()

    return tuple(hits)


# ---------------------------------------------------------------------------
# resolve_hits
# ---------------------------------------------------------------------------


def resolve_hits(hits: tuple[Hit, ...] | list[Hit]) -> ResolvedSteps:
    """Select the best non-overlapping hits, or report ambiguities.

    Mirrors ``resolveHits`` in matcher.ts exactly:
    1. Sort hits by match_start ascending, then by match length descending
       (longer match first for the same start position).
    2. Scan for ambiguities: consecutive hits with the same start AND the same
       length form a collision group.
    3. If any collisions exist, return ``kind="ambiguous"``.
    4. Otherwise, greedily select non-overlapping hits left-to-right.
    """
    hits_list = list(hits)
    if not hits_list:
        return ResolvedSteps(kind="ok", steps=(), collisions=())

    sorted_hits = sorted(
        hits_list,
        key=lambda h: (h.match_start, -(h.match_end - h.match_start)),
    )

    # --- ambiguity detection ---
    collisions: list[AmbiguityCollision] = []
    i = 0
    while i < len(sorted_hits):
        here = sorted_hits[i]
        here_len = here.match_end - here.match_start
        tied: list[Hit] = [here]
        j = i + 1
        while j < len(sorted_hits):
            candidate = sorted_hits[j]
            if (
                candidate.match_start == here.match_start
                and candidate.match_end - candidate.match_start == here_len
            ):
                tied.append(candidate)
                j += 1
            else:
                break
        if len(tied) > 1:
            collisions.append(
                AmbiguityCollision(
                    match_start=here.match_start,
                    match_end=here.match_end,
                    candidates=tuple(tied),
                )
            )
        i = j  # advance past the tie group (mirrors `i = j - 1` then loop `i++`)

    if collisions:
        return ResolvedSteps(kind="ambiguous", steps=(), collisions=tuple(collisions))

    # --- greedy non-overlapping selection ---
    steps: list[Hit] = []
    cursor = -1
    for hit in sorted_hits:
        if hit.match_start < cursor:
            continue
        steps.append(hit)
        cursor = hit.match_end

    return ResolvedSteps(kind="ok", steps=tuple(steps), collisions=())
