"""execute.py — port of typescript/packages/core/src/execute.ts.

Executes an ExecutionPlan: routes stimulus/sensor step returns,
merges immutable state, compares sensor returns via the diff helpers, and
inverts expected-failure outcomes.

This module is part of the functional core — no filesystem, no network, no
globals, no time.  It DOES invoke user-supplied handler callbacks (the shell
provides them), and handlers may be sync or ``async def``.
"""
from __future__ import annotations

import asyncio
import inspect
from dataclasses import dataclass, field
from typing import Any, Callable, Literal, Optional

from varar_core.cell_diff import (
    CellMismatchError,
    ReturnShapeError,
    compare_row,
    compare_table,
)
from varar_core.comparator import (
    ComparatorError,
    ImageReference,
    image_mismatch,
    no_comparator_error,
)
from varar_core.doc_string_diff import compare_doc_string
from varar_core.failure_anchor import (
    attach_failure_anchor,
    attach_failure_doc_path,
    failure_anchor,
)
from varar_core.param_diff import compare_params
from varar_core.plan import ExecutionPlan, PlannedImage, PlannedStep
from varar_core.release import (
    ExampleScope,
    ReleaseError,
    as_exception,
    attach_release_failures,
)


# ---------------------------------------------------------------------------
# Public types
# ---------------------------------------------------------------------------


class UnexpectedPassError(Exception):
    """Raised when an example with expected_outcome='fail' passes unexpectedly."""

    def __init__(self, message: str = "expected the example to fail, but it passed") -> None:
        super().__init__(message)
        self.name = "UnexpectedPassError"


def is_unexpected_pass_error(e: object) -> bool:
    """Return True if *e* is an UnexpectedPassError."""
    return isinstance(e, UnexpectedPassError)


@dataclass(frozen=True)
class StepObservation:
    """Per-step outcome emitted to the optional ExecutionObserver."""

    example_name: str
    example_index: int   # 0-based index within plan.examples
    ordinal: int         # 1-based index within the example's steps
    step_file: str       # step_def.expression_source_file
    outcome: Literal["pass", "fail"]
    error: Any = field(default=None)


# Creates one step file's state for one example: ``(step_file, scope) -> state``
# (or a coroutine resolving to it). ``scope`` is a fresh, opaque ExampleScope per
# example run, handed to both context ports, so a shell that remembers what a
# factory acquired (ADR 0021) can tell one example's resources from another's.
CreateContext = Callable[[str, ExampleScope], Any]

# The counterpart of CreateContext (ADR 0021): release what the state of
# ``step_file`` acquired — ``(step_file, state, failure, scope)``. Called once
# per example for every step file whose factory was called — also when that
# factory raised, with ``state`` None — after the last step, whatever happened,
# in reverse order of creation. ``failure`` is what failed the example (None
# when it passed), decided before any release runs. A release reports its errors
# by returning them (so every resource is released even when one fails) or by
# raising; either way they are reported IN ADDITION to the example's own
# failure, never instead of it. May return a coroutine resolving to the errors.
ReleaseContext = Callable[[str, Any, Any, ExampleScope], Any]

# Turns an image's path from the workspace root into the path a comparator can
# open (ADR 0023). The core resolves nothing against a filesystem; a shell that
# knows where the project is does. Without it a comparator gets the path as
# planned.
ResolveImage = Callable[[str], str]


@dataclass
class ExecutePorts:
    """Ports that execute_plan requires from the shell."""

    sink: Any                                            # TestSink protocol
    reporter: Any                                        # Reporter protocol
    create_context: Optional[CreateContext] = None
    observer: Optional[Any] = None                       # ExecutionObserver protocol
    release_context: Optional[ReleaseContext] = None
    resolve_image: Optional[ResolveImage] = None


@dataclass
class CollectPorts:
    """Ports for collect_examples (the sink is wired internally)."""

    reporter: Any
    create_context: Optional[CreateContext] = None
    observer: Optional[Any] = None
    release_context: Optional[ReleaseContext] = None
    resolve_image: Optional[ResolveImage] = None


@dataclass(frozen=True)
class QueuedExample:
    """A named, runnable example returned by collect_examples."""

    name: str
    run: Callable[[], None]


# ---------------------------------------------------------------------------
# Public functions
# ---------------------------------------------------------------------------


def collect_examples(plan: ExecutionPlan, ports: CollectPorts) -> tuple[QueuedExample, ...]:
    """Collect all examples into an ordered tuple of QueuedExamples.

    Port of collectExamples() from execute.ts.  Wires a capturing sink and
    forwards the remaining ports to execute_plan.
    """
    queue: list[QueuedExample] = []

    class _CaptureSink:
        def example(self, name: str, run: Callable, info: Any = None) -> None:
            queue.append(QueuedExample(name=name, run=run))

    execute_plan(
        plan,
        ExecutePorts(
            sink=_CaptureSink(),
            reporter=ports.reporter,
            create_context=ports.create_context,
            observer=ports.observer,
            release_context=ports.release_context,
            resolve_image=ports.resolve_image,
        ),
    )
    return tuple(queue)


def execute_plan(plan: ExecutionPlan, ports: ExecutePorts) -> None:
    """Execute an ExecutionPlan, routing each step through the ports.

    Port of executePlan() from execute.ts.

    - Diagnostics are forwarded through ``ports.reporter``.
    - Each example is registered with ``ports.sink.example(name, run, info)``.
    - The ``run`` callable is **synchronous**; async handlers are driven to
      completion internally via ``asyncio.run()``.
    - State is per-stepfile and deep-frozen between steps.
    - Sensor returns are compared against the Markdown; mismatches raise errors.
    - Examples with ``expected_outcome='fail'`` have their outcome inverted.
    """
    for d in plan.diagnostics:
        ports.reporter.diagnostic(d)

    _create_context: CreateContext = (
        ports.create_context if ports.create_context is not None else lambda _f, _s: {}
    )
    _release_context = ports.release_context
    oath_path = plan.doc.path

    for example_index, ex in enumerate(plan.examples):
        # Deduplicated step lines, preserving document order.
        seen_lines: dict[int, None] = {}
        for s in ex.steps:
            seen_lines[s.match_span.start_line] = None
        info = {"lines": list(seen_lines.keys())}

        def _make_run(
            ex: Any = ex,
            example_index: int = example_index,
        ) -> Callable[[], None]:
            def run() -> None:
                # One frozen state object per stepfile, lazily created.
                state_by_file: dict[str, Any] = {}
                # The step files whose factory was called, in order — including
                # one whose factory raised, which may still have acquired
                # something.
                created: list[str] = []
                scope = ExampleScope()
                last_return: Any = None
                thrown: Any = None

                for i, step in enumerate(ex.steps):
                    file: str = step.step_def.expression_source_file

                    # Build the trailing extra arg list (data table or doc string).
                    extra: list[Any] = []
                    if step.data_table is not None:
                        # [header_cells, row1_cells, row2_cells, ...]
                        extra.append(
                            [
                                list(step.data_table.header.cells),
                                *[list(row.cells) for row in step.data_table.rows],
                            ]
                        )
                    elif step.doc_string is not None:
                        extra.append(step.doc_string.content)

                    try:
                        # The image block after the step (ADR 0023) is the
                        # handler's last argument. A target that is no file in
                        # the project fails the step here.
                        image: ImageReference | None = None
                        if step.image is not None:
                            image = _image_reference(step.image, ports.resolve_image)
                            extra.append(image)

                        # Lazy initialisation of per-file state. A factory that
                        # raises fails the step that needed its state.
                        if file not in created:
                            created.append(file)
                            ctx = _create_context(file, scope)
                            if inspect.iscoroutine(ctx):
                                ctx = asyncio.run(ctx)
                            state_by_file[file] = ctx
                        state = state_by_file[file]

                        returned = step.step_def.handler(state, *step.args, *extra)
                        if inspect.iscoroutine(returned):
                            returned = asyncio.run(returned)
                        last_return = returned

                        kind = step.step_def.kind

                        if kind == "stimulus":
                            # Full replacement: the returned dict IS the next state.
                            # There is no merge — a return with fewer keys shrinks
                            # the state. None is a no-op; any other type is a
                            # contract violation.
                            #
                            # The state is the author's own value, handed back
                            # untouched: we do not freeze it, and a dict stays a
                            # dict rather than becoming a MappingProxyType. Whether
                            # it is immutable is the author's call.
                            if returned is not None:
                                if not isinstance(returned, dict):
                                    raise ReturnShapeError(
                                        "a stimulus must return the complete next"
                                        " state, or nothing to leave it unchanged"
                                    )
                                state = returned
                                state_by_file[file] = state

                        elif kind == "sensor":
                            # Header-bound rows skip the slot contract (they return
                            # a row object compared via compare_row after the loop).
                            if ex.row_checks is None:
                                # A sensor's comparison slots are its expression
                                # parameters followed by the trailing data table or
                                # doc string, if any. Zero slots: nothing to compare
                                # against — a returned value is a mistake (raise to
                                # fail, return nothing to pass). One slot: the return
                                # IS that slot's value (never a tuple, so a parameter
                                # type transforming to a list is compared as-is).
                                # Two or more: a positional list, one per slot.
                                #
                                # With one or more slots the return is REQUIRED:
                                # returning nothing used to skip the comparison
                                # silently, so a typo in an attribute lookup turned
                                # an assertion into a no-op. Raise to fail instead.
                                slot_count = len(step.args) + len(extra)
                                if slot_count == 0:
                                    if returned is not None:
                                        raise ReturnShapeError(
                                            "this sensor has no parameters, data table or"
                                            " doc string — nothing to compare a return"
                                            " value against (raise to fail, return"
                                            " nothing to pass)"
                                        )
                                elif returned is None:
                                    raise ReturnShapeError(
                                        f"a sensor with {slot_count} slot(s) must return"
                                        " one value per slot, got nothing"
                                    )
                                else:
                                    if slot_count == 1:
                                        slots: list[Any] = [returned]
                                    else:
                                        if not isinstance(returned, (list, tuple)):
                                            raise ReturnShapeError(
                                                f"a sensor with {slot_count} slots"
                                                f" must return a list of {slot_count}"
                                                f" values, got {type(returned).__name__}"
                                            )
                                        if len(returned) != slot_count:
                                            raise ReturnShapeError(
                                                f"sensor return must have {slot_count}"
                                                f" element(s), got {len(returned)}"
                                            )
                                        slots = list(returned)
                                    # Inline parameter comparison.
                                    inline_returned = slots[: len(step.args)]
                                    # Sliced at plan time from the document
                                    # the step was written in — which, for a
                                    # step spliced in by a reference block,
                                    # is not plan.doc.
                                    source_texts = list(step.param_texts)
                                    param_diffs = [
                                        d
                                        for d in compare_params(
                                            inline_returned,
                                            list(step.args),
                                            list(step.param_spans),
                                            source_texts,
                                            list(step.formats),
                                        )
                                    ]
                                    if param_diffs:
                                        raise CellMismatchError(param_diffs)
                                    # Trailing table / doc string occupies the last slot.
                                    if step.data_table is not None:
                                        bad = [
                                            d
                                            for d in compare_table(
                                                slots[len(step.args)], step.data_table
                                            )
                                        ]
                                        if bad:
                                            raise CellMismatchError(bad)
                                    elif step.doc_string is not None:
                                        diff = compare_doc_string(
                                            slots[len(step.args)],
                                            step.doc_string.content,
                                            step.doc_string.span,
                                        )
                                        if diff is not None:
                                            raise CellMismatchError([diff])
                                    elif step.image is not None and image is not None:
                                        # Varar compares no images itself: the
                                        # project's comparator gets the image
                                        # the oath points at and the return,
                                        # untouched.
                                        comparator = step.image.comparator
                                        if comparator is None:
                                            raise no_comparator_error(image)
                                        answer = comparator.compare(
                                            image, slots[len(step.args)]
                                        )
                                        if inspect.iscoroutine(answer):
                                            answer = asyncio.run(answer)
                                        diff = image_mismatch(
                                            answer,
                                            image,
                                            step.image.path or image.path,
                                            step.image.span,
                                            comparator,
                                            oath_path,
                                        )
                                        if diff is not None:
                                            raise CellMismatchError([diff])

                        else:
                            raise ReturnShapeError(f"unknown step kind: {kind}")

                    except Exception as err:
                        augmented = _augment_stack(err, step, oath_path)
                        if ports.observer is not None:
                            ports.observer.step(
                                StepObservation(
                                    example_name=ex.name,
                                    example_index=example_index,
                                    ordinal=i + 1,
                                    step_file=file,
                                    outcome="fail",
                                    error=augmented,
                                )
                            )
                        thrown = augmented
                        break

                    # Step passed — notify observer.
                    if ports.observer is not None:
                        ports.observer.step(
                            StepObservation(
                                example_name=ex.name,
                                example_index=example_index,
                                ordinal=i + 1,
                                step_file=file,
                                outcome="pass",
                            )
                        )

                # Header-bound row checks (run after all steps complete).
                if thrown is None and ex.row_checks:
                    # Like a slotted sensor, a header-bound row step must answer the
                    # row it is bound to: no return means nothing was compared.
                    row_error = (
                        ReturnShapeError(
                            "a header-bound row step must return a row object with"
                            " one value per bound cell, got nothing"
                        )
                        if last_return is None
                        else None
                    )
                    bad = list(compare_row(last_return, ex.row_checks))
                    if row_error is not None or bad:
                        last_step: PlannedStep = ex.steps[-1]
                        augmented = _augment_stack(
                            row_error if row_error is not None else CellMismatchError(bad),
                            last_step,
                            oath_path,
                        )
                        if ports.observer is not None:
                            ports.observer.step(
                                StepObservation(
                                    example_name=ex.name,
                                    example_index=example_index,
                                    ordinal=len(ex.steps),
                                    step_file=last_step.step_def.expression_source_file,
                                    outcome="fail",
                                    error=augmented,
                                )
                            )
                        thrown = augmented

                # The example's verdict, decided before release: what it will
                # report.
                failed = False
                failure: Any = None
                if ex.expected_outcome == "fail":
                    if thrown is None:
                        last_step_or_none = ex.steps[-1] if ex.steps else None
                        e = UnexpectedPassError()
                        failed = True
                        failure = (
                            _augment_stack(e, last_step_or_none, oath_path)
                            if last_step_or_none is not None
                            else e
                        )
                    elif ex.expected_error_message is not None:
                        if ex.expected_error_message not in str(thrown):
                            failed = True
                            failure = thrown
                    # else: satisfied expected-failure → resolve (pass)
                elif thrown is not None:
                    failed = True
                    failure = thrown

                # Release every state that was created, last first (ADR 0021).
                # One release that fails does not stop the others.
                release_errors: list[Exception] = []
                if _release_context is not None:
                    for created_file in reversed(created):
                        try:
                            errors = _release_context(
                                created_file,
                                state_by_file.get(created_file),
                                failure if failed else None,
                                scope,
                            )
                            if inspect.iscoroutine(errors):
                                errors = asyncio.run(errors)
                            if errors:
                                release_errors.extend(as_exception(e) for e in errors)
                        except Exception as err:
                            release_errors.append(err)

                if failed:
                    if release_errors:
                        attach_release_failures(failure, release_errors)
                    raise failure
                if release_errors:
                    raise ReleaseError(release_errors)

            return run

        ports.sink.example(ex.name, _make_run(), info)


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------


def _augment_stack(err: Exception, step: PlannedStep, oath_path: str) -> Exception:
    """Attach a synthetic location note pointing at the failing step in the .md.

    Mirrors augmentStack() from execute.ts — instead of injecting into a JS
    stack string, Python 3.11 ``add_note()`` appends the frame so that pytest
    and tracebacks display it.  The note mirrors the TS format::

        at <step text> (<path>:<line>:<col>)
    """
    # Editors resolve the failure's location from this note; failure_anchor
    # decides where it points, and the conformance trace pins that same rule
    # across ports. The note can only carry the anchor's START, so the anchor
    # rides along on the error as well — that's what lets a renderer underline
    # the failing step rather than its whole line.
    anchor = failure_anchor(err, step.match_span)
    attach_failure_anchor(err, anchor)
    # A step spliced in by a reference block has spans in the document it was
    # WRITTEN in, so both the note and the payload must name that file —
    # otherwise the note points an editor at the running oath's line N, which is
    # some other sentence entirely.
    if step.doc_path is not None:
        attach_failure_doc_path(err, step.doc_path)
    source_path = step.doc_path or oath_path
    if not isinstance(err, Exception):
        return err  # type: ignore[return-value]
    label = step.text[:60] + "…" if len(step.text) > 60 else step.text
    frame = f"    at {label} ({source_path}:{anchor.start_line}:{anchor.start_col})"
    err.add_note(frame)
    return err


def _image_reference(image: PlannedImage, resolve: Optional[ResolveImage]) -> ImageReference:
    """The image as a comparator (or a stimulus) gets it. An image block's
    target is a file beside ``varar.config.json`` or below it, with an
    extension that says what it is; anything else fails the step."""
    if image.path is None:
        name = image.target[image.target.rfind("/") + 1 :] or "welcome.png"
        raise ComparatorError(
            f"{image.target} is not a file beside the oath: an image block's target "
            f"must be a relative path, such as ./images/{name}"
        )
    if image.path == ".." or image.path.startswith("../"):
        raise ComparatorError(
            f"{image.target} is outside the project: an image block's target must be "
            "a file beside varar.config.json or below it"
        )
    if image.media_type is None:
        raise ComparatorError(
            f"cannot tell the media type of {image.target} from its extension"
        )
    return ImageReference(
        target=image.target,
        path=resolve(image.path) if resolve is not None else image.path,
        media_type=image.media_type,
        alt=image.alt,
        title=image.title,
    )
