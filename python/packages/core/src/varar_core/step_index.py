"""Which steps can possibly match a sentence — port of
typescript/packages/core/src/step-index.ts.

Without this every step's pattern runs against every sentence, and matching a
project costs sentences × steps; with it, a sentence only pays for the steps
that share a word with it (varar-dev/varar#130).

It is an optimisation and nothing else: the candidates it returns are a
superset of the steps that match, in registration order, so the matcher finds
exactly the hits it would find by trying them all.
"""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Protocol

from cucumber_expressions.ast import NodeType
from cucumber_expressions.expression import CucumberExpression
from cucumber_expressions.expression_parser import CucumberExpressionParser

# A run of letters, digits and underscores. Python's ``\w`` is the TypeScript
# reference's ``[\p{L}\p{N}_]``; the index is only sound if the same
# definition splits both expressions and sentences, which it does here.
WORD = re.compile(r"\w+")


@dataclass(frozen=True, slots=True)
class StepScan:
    """What the matcher needs from a step expression, derived once when the
    step is registered rather than once per sentence it is tried against.

    ``pattern``: the expression's regexp without its ``^…$`` anchors, so it
    finds the expression anywhere in a sentence.
    ``keywords``: words every sentence matching this expression must contain as
    whole words — see :func:`keywords_of`. Empty when the expression guarantees
    none.
    """

    pattern: re.Pattern[str]
    keywords: tuple[str, ...]


class _Scanned(Protocol):
    @property
    def scan(self) -> StepScan: ...


@dataclass(frozen=True, slots=True)
class StepIndex:
    """``by_keyword``: step positions (indexes into the registry's steps), each
    filed under the one keyword of its expression that fewest other steps
    share. ``unindexed``: steps whose expression guarantees no word — always
    candidates."""

    by_keyword: Mapping[str, tuple[int, ...]]
    unindexed: tuple[int, ...]


def step_scan(expression: str, compiled: CucumberExpression) -> StepScan:
    # cucumber-expressions anchors its regexp (`^…$`); strip the anchors to
    # scan for the expression inside a longer sentence. The compiled pattern's
    # flags are kept.
    regexp = compiled.tree_regexp.regexp
    source = regexp.pattern
    if source.startswith("^"):
        source = source[1:]
    if source.endswith("$"):
        source = source[:-1]
    return StepScan(pattern=re.compile(source, regexp.flags), keywords=keywords_of(expression))


def keywords_of(expression: str) -> tuple[str, ...]:
    """The words of an expression's literal text that any matching sentence
    must contain *as whole words*, so that looking a sentence's own words up
    finds the expression.

    Only top-level text counts: an optional ``(s)`` may be absent, an
    alternation ``a/b`` is one of several. And only a word with literal text
    on both sides of it: the neighbours are then part of every match, so the
    word is delimited in the sentence exactly as it is in the expression. A
    word at either end of a literal run touches a parameter, a group, or the
    edge of the match, and can be glued to more word characters there —
    ``{int}kg`` matches inside ``5kg``, and ``log in`` matches inside
    ``blog in``. Such an expression is still found, through another of its
    words or by being tried against every sentence.
    """
    ast = CucumberExpressionParser().parse(expression)
    keywords: list[str] = []
    run: list[str] = []

    def flush() -> None:
        text = "".join(run)
        run.clear()
        for m in WORD.finditer(text):
            start, end = m.start(), m.end()
            if start == 0 or end == len(text):
                continue
            # A lone surrogate next to the word could pair up with whatever a
            # parameter matches beside it in a UTF-16 string. Python strings
            # never pair them, but the keywords stay those of the reference.
            if _is_surrogate(text[start - 1]) or _is_surrogate(text[end]):
                continue
            if m.group(0) not in keywords:
                keywords.append(m.group(0))

    for node in ast.nodes or []:
        # `text` is the literal as it must appear in a sentence (escapes
        # resolved) — the same string the expression's regexp is built from.
        if node.ast_type == NodeType.TEXT:
            run.append(node.text)
        else:
            flush()
    flush()
    return tuple(keywords)


def _is_surrogate(ch: str) -> bool:
    return "\ud800" <= ch <= "\udfff"


def create_step_index(steps: Sequence[_Scanned]) -> StepIndex:
    frequency: dict[str, int] = {}
    for step in steps:
        for keyword in step.scan.keywords:
            frequency[keyword] = frequency.get(keyword, 0) + 1
    by_keyword: dict[str, list[int]] = {}
    unindexed: list[int] = []
    for position, step in enumerate(steps):
        # File the step under its rarest keyword (the first of them on a tie),
        # so a common word like `the` does not make it a candidate for every
        # sentence.
        rarest: str | None = None
        for keyword in step.scan.keywords:
            if rarest is None or frequency[keyword] < frequency[rarest]:
                rarest = keyword
        if rarest is None:
            unindexed.append(position)
        else:
            by_keyword.setdefault(rarest, []).append(position)
    return StepIndex(
        by_keyword={k: tuple(v) for k, v in by_keyword.items()},
        unindexed=tuple(unindexed),
    )


def candidate_steps(index: StepIndex, steps: Sequence[_Scanned], sentence: str) -> tuple[int, ...]:
    """Positions of the steps worth trying against *sentence*, in registration
    order — the order the matcher reports hits in, which decides how ties read
    in an ambiguity diagnostic."""
    words = set(WORD.findall(sentence))
    candidates = list(index.unindexed)
    for word in words:
        for position in index.by_keyword.get(word, ()):
            # Filed under one keyword, but a match needs all of them.
            if all(keyword in words for keyword in steps[position].scan.keywords):
                candidates.append(position)
    candidates.sort()
    return tuple(candidates)
