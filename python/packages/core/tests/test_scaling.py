"""Parsing and planning an oath must cost time proportional to its length.

Taking each span by walking the source from its first character made both
quadratic, and nothing noticed until a 107-oath suite spent minutes loading
(varar-dev/varar#130). Port of typescript/packages/core/tests/scaling.test.ts.

The check never reads a number of milliseconds. It gives the same amount of
text to both sides — one long oath, and the same number of lines as many short
ones — and compares the CPU time each takes. Linear work costs the two about
the same; quadratic work costs the long oath COPIES times more. Both sides run
for about as long and allocate about as much, and they are measured in turns,
so a busy machine, the garbage collector and the scheduler weigh on both alike;
CPU time leaves out the time spent waiting for a core. The bound sits between
1× and COPIES× with a factor of three or more to spare on either side.
"""
from __future__ import annotations

import time
from collections.abc import Callable

from varar_core.parse import parse
from varar_core.plan import plan
from varar_core.reference import empty_workspace
from varar_core.registry import add_step, create_registry

SHORT_LINES = 100
COPIES = 16
BOUND = 5
ROUNDS = 5


def _oath(lines: int) -> str:
    out = ["# Rules", ""]
    for i in range(lines):
        if i % 20 == 0:
            out += ["", f"## Rule {i}", ""]
        if i % 4 == 3:
            out += ["", "| role | page | ok |", "|---|---|---|", f"| r{i} | p{i} | yes |", ""]
        else:
            # Astral characters keep the UTF-16 bookkeeping on its slow path.
            out.append(f"- A user with role r{i} opens the page p{i}. Then the title is visible 😀.")
    return "\n".join(out) + "\n"


def _cpu_seconds(fn: Callable[[], None]) -> float:
    start = time.process_time()
    fn()
    return time.process_time() - start


def test_parsing_and_planning_is_linear_in_the_length_of_the_oath() -> None:
    registry = create_registry()
    for i, expression in enumerate(
        ["a user with role {word} opens the page {word}", "the title is visible 😀"]
    ):
        registry = add_step(
            registry,
            expression=expression,
            expression_source_file="steps.py",
            expression_source_line=i + 1,
            handler=lambda *_: None,
        )

    def run(source: str) -> None:
        planned = plan(parse("rules.md", source), registry, empty_workspace())
        # Guard the test itself: the oath must be matching steps, not skipping them.
        assert planned.examples

    short = _oath(SHORT_LINES)
    long = _oath(SHORT_LINES * COPIES)

    def many_short() -> None:
        for _ in range(COPIES):
            run(short)

    def one_long() -> None:
        run(long)

    # Warm up both before measuring either.
    many_short()
    one_long()
    short_s = float("inf")
    long_s = float("inf")
    for _ in range(ROUNDS):
        short_s = min(short_s, _cpu_seconds(many_short))
        long_s = min(long_s, _cpu_seconds(one_long))
    assert long_s / short_s < BOUND, (
        f"{COPIES} oaths of {SHORT_LINES} lines: {short_s}s CPU; "
        f"one of {SHORT_LINES * COPIES}: {long_s}s CPU"
    )
