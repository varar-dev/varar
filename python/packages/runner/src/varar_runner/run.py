from __future__ import annotations
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any
from varar_core.diagnostics import DiagnosticLevels
from varar_core.execute import CollectPorts, collect_examples
from varar_core.parse import parse
from varar_core.plan import ExecutionPlan, PlannedExample, plan
from varar_core.reference import OathWorkspace
from varar_core.registry import Registry
from varar_core.release import is_release_error, read_release_failures

class RecordingReporter:
    def __init__(self) -> None:
        self.diagnostics: list[Any] = []
    def diagnostic(self, d: Any) -> None:
        self.diagnostics.append(d)

def plan_oath(
    path: str,
    source: str,
    registry: Registry,
    workspace: OathWorkspace,
    # varar.config.json's `diagnostics`: the level of each configurable
    # diagnostic. Left out, each has its default level.
    levels: DiagnosticLevels | None = None,
) -> ExecutionPlan:
    return plan(parse(path, source), registry, workspace, levels)

def examples_with_runs(
    execution_plan: ExecutionPlan,
    create_context: Callable[..., Any],
    reporter: Any,
    release_context: Callable[..., Any] | None = None,
    # Turns an image's path from the workspace root into one a comparator can
    # open (ADR 0023): the adapter knows where the project is.
    resolve_image: Callable[[str], str] | None = None,
) -> tuple[tuple[PlannedExample, Callable[[], None]], ...]:
    queue = collect_examples(
        execution_plan,
        CollectPorts(
            reporter=reporter,
            create_context=create_context,
            release_context=release_context,
            resolve_image=resolve_image,
        ),
    )
    # collect_examples preserves plan.examples order
    return tuple((ex, q.run) for ex, q in zip(execution_plan.examples, queue, strict=True))


@dataclass(frozen=True, slots=True)
class DiagnosticFailure:
    """One plan diagnostic the adapter surfaces as a failing test item.

    ``name`` is ``varar:diagnostic:<code>`` and ``message`` is
    ``<oath_path>:<line>:<col>: <diagnostic message>`` — named and worded the
    same in every port (ADR 0016), so a runner's output says where the
    authoring mistake is.
    """

    code: str
    name: str
    message: str
    line: int
    col: int


def diagnostic_failures(
    execution_plan: ExecutionPlan, oath_path: str
) -> tuple[DiagnosticFailure, ...]:
    """The plan's error-severity diagnostics as failing-item descriptions.

    An ambiguous step or a broken reference (ADR 0016) plans to no example, so
    without these the suite would stay green having checked nothing: every
    error diagnostic fails the run, as one item per diagnostic, once per oath.
    """
    return tuple(
        DiagnosticFailure(
            code=d.code,
            name=f"varar:diagnostic:{d.code}",
            message=f"{oath_path}:{d.span.start_line}:{d.span.start_col}: {d.message}",
            line=d.span.start_line,
            col=d.span.start_col,
        )
        for d in execution_plan.diagnostics
        if d.severity == "error"
    )


def with_release_failures(error: BaseException) -> BaseException:
    """The error an adapter raises for an example that raised *error*.

    When releasing the example's state also failed (ADR 0021), the release
    errors are reported beside the example's own failure, never instead of it:
    one ``ExceptionGroup``, the example's failure first. A passed example whose
    release failed raised a ``ReleaseError``, which is already such a group, so
    it is returned as it is — as is an error with no release errors.
    """
    released = read_release_failures(error)
    if not released or is_release_error(error) or not isinstance(error, Exception):
        return error
    return ExceptionGroup(
        "the example failed, and releasing its state failed too",
        [error, *(e for e in released if isinstance(e, Exception))],
    )
