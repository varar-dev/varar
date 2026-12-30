"""test_image.py — ADR 0023: an image block is a slot, and the project's
comparator decides. Port of image.test.ts; what the conformance bundles
37 and 38 already pin (targets, media types, the wildcard, the messages) is
left to them.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable, Optional

from varar_core.cell_diff import FileContent, is_cell_mismatch_error
from varar_core.comparator import ComparatorError, ComparatorRegistration, ImageFile
from varar_core.execute import ExecutePorts, execute_plan
from varar_core.failure import produced_files, to_failure
from varar_core.media_type import extension_of, media_type_of
from varar_core.parse import parse
from varar_core.plan import plan
from varar_core.registry import StepDefinition, build_registry
from varar_core.reference import empty_workspace
from varar_core.result import CellDifference

OATH = "# Chart\n\nSales were 3. The chart looks like this:\n\n![Three bars](img/chart.png)\n"


@dataclass(frozen=True)
class Content:
    media_type: str
    bytes: bytes


@dataclass(frozen=True)
class Mismatch:
    summary: str
    actual: Any
    difference: Any = None


def _step(expression: str, kind: str, handler: Callable[..., Any]) -> StepDefinition:
    return StepDefinition(
        expression=expression,
        expression_source_file="s.steps.py",
        expression_source_line=1,
        handler=handler,
        kind=kind,  # type: ignore[arg-type]
    )


SALES = _step("Sales were {int}", "stimulus", lambda state, n: None)


def _chart(returned: Any) -> StepDefinition:
    return _step("The chart looks like this:", "sensor", lambda state, image: returned)


class _Reporter:
    def diagnostic(self, d: Any) -> None:
        pass


def _run(
    source: str,
    steps: list[StepDefinition],
    comparators: dict[str, Callable[..., Any]] | None = None,
    resolve_image: Optional[Callable[[str], str]] = None,
    path: str = "varar/chart.md",
) -> BaseException | None:
    registry = build_registry(
        [],
        steps,
        [ComparatorRegistration(media_type=m, compare=c) for m, c in (comparators or {}).items()],
    )
    runs: list[Callable[[], None]] = []

    class _Sink:
        def example(self, name: str, run: Callable[[], None], info: Any = None) -> None:
            runs.append(run)

    execute_plan(
        plan(parse(path, source), registry, empty_workspace()),
        ExecutePorts(sink=_Sink(), reporter=_Reporter(), resolve_image=resolve_image),
    )
    try:
        for run in runs:
            run()
    except BaseException as error:  # noqa: BLE001 — the test inspects it
        return error
    return None


def test_a_paragraph_that_is_only_an_image_is_an_image_block() -> None:
    doc = parse("a.md", 'Look:\n\n![A chart](chart.png "Sales")\n')
    image = doc.examples[0].body[1]
    assert (image.kind, image.alt, image.target, image.title) == (  # type: ignore[union-attr]
        "image",
        "A chart",
        "chart.png",
        "Sales",
    )
    span = image.target_span  # type: ignore[union-attr]
    assert doc.source[span.start_offset : span.end_offset] == "chart.png"


def test_the_target_is_found_after_the_alt_even_when_the_alt_holds_the_same_text() -> None:
    doc = parse("a.md", "Look:\n\n![xa](a)\n")
    span = doc.examples[0].body[1].target_span  # type: ignore[union-attr]
    assert (span.start_offset, span.end_offset) == (13, 14)


def test_an_image_with_words_around_it_stays_a_paragraph() -> None:
    doc = parse("a.md", "Look: ![A chart](chart.png)\n")
    assert [b.kind for b in doc.examples[0].body] == ["paragraph"]


def test_the_media_type_is_told_from_the_target_alone() -> None:
    assert media_type_of("a/b/Chart.PNG") == "image/png"
    assert media_type_of("chart.svg") == "image/svg+xml"
    assert media_type_of("chart") is None
    assert media_type_of(".png") is None
    assert extension_of("image/jpeg") == "jpg"
    assert extension_of("application/x-unknown") == "bin"


def test_the_comparator_gets_the_image_and_what_the_sensor_returned_untouched() -> None:
    seen: list[Any] = []
    returned = object()

    def compare(expected: Any, actual: Any) -> None:
        seen.append((expected, actual))

    error = _run(
        OATH, [SALES, _chart(returned)], {"image/png": compare}, lambda p: f"/project/{p}"
    )
    assert error is None
    expected, actual = seen[0]
    assert actual is returned
    assert (expected.target, expected.path, expected.media_type, expected.alt, expected.title) == (
        "img/chart.png",
        "/project/varar/img/chart.png",
        "image/png",
        "Three bars",
        None,
    )


def test_a_mismatch_is_one_cell_whose_two_sides_are_files() -> None:
    def compare(expected: Any, actual: Any) -> Mismatch:
        return Mismatch(
            "2 of 9 pixels differ", Content("image/png", b"got"), Content("image/png", b"diff")
        )

    error = _run(OATH, [SALES, _chart(b"got")], {"image/png": compare}, lambda p: f"/project/{p}")
    assert is_cell_mismatch_error(error)
    assert str(error) == (
        "image: expected img/chart.png but was "
        ".varar/artifacts/varar/chart.md/5-actual.png (2 of 9 pixels differ)"
    )
    (cell,) = error.cells  # type: ignore[union-attr]
    # The expected side is the file in the oath, from the workspace root — not
    # the path the shell resolved for the comparator.
    assert cell.expected.value == ImageFile(path="varar/img/chart.png", media_type="image/png")
    assert cell.actual.value == FileContent(
        path=".varar/artifacts/varar/chart.md/5-actual.png", media_type="image/png", bytes=b"got"
    )
    assert [(f.path, f.bytes) for f in produced_files(error)] == [
        (".varar/artifacts/varar/chart.md/5-actual.png", b"got"),
        (".varar/artifacts/varar/chart.md/5-difference.png", b"diff"),
    ]
    (failed,) = to_failure(error, "varar/chart.md", 3).cells or ()
    assert failed.actual == ".varar/artifacts/varar/chart.md/5-actual.png"
    assert failed.media_type == "image/png"
    assert failed.difference == CellDifference(
        summary="2 of 9 pixels differ",
        path=".varar/artifacts/varar/chart.md/5-difference.png",
        media_type="image/png",
    )


def test_a_comparator_may_be_a_coroutine() -> None:
    async def compare(expected: Any, actual: Any) -> Mismatch:
        return Mismatch("differs", Content("image/png", b"got"))

    error = _run(OATH, [SALES, _chart(b"got")], {"image/png": compare})
    assert is_cell_mismatch_error(error)
    assert [f.path for f in produced_files(error)] == [
        ".varar/artifacts/varar/chart.md/5-actual.png"
    ]


def test_a_stimulus_gets_the_image_as_its_last_argument_and_nothing_is_compared() -> None:
    seen: list[Any] = []

    def trace(state: Any, image: Any) -> None:
        seen.append(image)

    error = _run("# T\n\nI trace this:\n\n![A cat](cat.png)\n", [_step("I trace this:", "stimulus", trace)])
    assert error is None
    assert (seen[0].alt, seen[0].path) == ("A cat", "varar/cat.png")


def test_a_comparator_that_answers_something_else_is_a_wiring_error() -> None:
    for answer in ("no", Mismatch("differs", b"bytes"), Mismatch("differs", Content("image/png", b"x"), "picture")):
        error = _run(OATH, [SALES, _chart(b"got")], {"image/png": lambda e, a, answer=answer: answer})
        assert isinstance(error, ComparatorError)
        assert str(error).startswith("the comparator for image/png must answer None, or an ImageMismatch")
