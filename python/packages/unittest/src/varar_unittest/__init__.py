"""unittest adapter for var.

One call in a test module turns every oath matched by varar.config.json into
generated ``unittest.TestCase`` classes — one class per oath file, one test
method per example::

    # test_var.py
    from varar_unittest import generate_tests

    generate_tests(globals())

Plain ``python -m unittest`` (or any unittest-compatible runner) then
discovers and runs them like hand-written tests: ``-v`` shows one line per
example, ``-k`` selects by name, and dotted ids
(``test_varar.hello_varar_md.test_greeting``) address a single example.
"""
from __future__ import annotations

import atexit
import os
import re
import sys
import unittest
from pathlib import Path
from typing import Any, Callable

from varar_config import read_config
from varar_core.cell_diff import ReturnShapeError, is_cell_mismatch_error
from varar_core.diagnostics import DiagnosticLevels, drift_detected
from varar_core.drift import new_example_notice, prune_baselines, reconcile_drift
from varar_core.execute import is_unexpected_pass_error
from varar_core.failure import to_example_failures
from varar_core.parse import parse
from varar_core.reference import OathWorkspace, build_workspace
from varar_core.result import ExampleResult
from varar_core.select import SelectionError
from varar_runner.baseline_store import create_file_baseline_store
from varar_runner.discovery import find_oaths
from varar_runner.group import SKIP_REASON, PickedGroup, pick_group, selected_keys
from varar_runner.render import render_failure
from varar_runner.results import ResultsCollector
from varar_runner.run import (
    RecordingReporter,
    diagnostic_failures,
    examples_with_runs,
    plan_oath,
    with_release_failures,
)
from varar_runner.steps import LoadedSteps, load_steps

__version__ = "0.0.0"


def generate_tests(namespace: dict[str, Any], root: str | Path | None = None) -> None:
    """Generate unittest test cases for every oath into *namespace*.

    Reads ``varar.config.json`` from *root* (default: the directory of the
    module *namespace* belongs to, via its ``__file__``), loads the step
    definition files it globs, and assigns one ``unittest.TestCase`` subclass
    per matched oath file into *namespace* — one ``test_*`` method per
    example.
    """
    if root is None:
        root = Path(namespace["__file__"]).parent
    root = Path(os.path.abspath(root))
    cfg = read_config(root)
    oaths = find_oaths(cfg.docs_include, cfg.docs_exclude, root)
    # The group VARAR_GROUP picked (ADR 0020). An undeclared group, a missing
    # selection file, or a selection file line naming no discovered oath raises
    # here, while the test module imports — before any example runs, and with
    # no test generated, so unittest reports the module as failing to load.
    picked = pick_group(root, cfg, [_rel_of(p, root) for p in oaths])
    group = picked.name if picked is not None else None
    loaded = load_steps(cfg.steps, root, group)
    store = create_file_baseline_store(root)
    module_name = namespace.get("__name__")

    # Drop baselines for oaths the config no longer discovers. Reconciliation is
    # per-oath and never sees a path that has gone, so the lock would otherwise
    # accumulate dead entries forever (#70). Once per run, keyed off the config
    # globs — which here IS the full set, since generate_tests always discovers
    # everything.
    prune_baselines(
        store,
        [p.relative_to(root).as_posix() for p in oaths],
        update=os.environ.get("VARAR_UPDATE") in ("1", "true"),
    )

    # unittest has no end-of-run hook, so the collector flushes at process exit
    # (ADR 0014). Only the examples that actually ran are written, which is what
    # a filtered run (`-k`) should leave behind. A group run's go under
    # .varar/<group>/, beside the full run's.
    results = ResultsCollector(group)
    atexit.register(results.write_all, root)

    # Whether a section is a standalone example depends on whether another oath
    # references it, which is whole-project knowledge (ADR 0016). Built here,
    # from the config globs — the full set, never the filtered view a `-k` run
    # would leave.
    workspace = _project_workspace(oaths, root)

    for oath_path in oaths:
        cls = _oath_test_case(
            oath_path, root, loaded, module_name, store, results, workspace, picked, cfg.diagnostics
        )
        namespace[cls.__name__] = cls


def _rel_of(oath_path: Path, root: Path) -> str:
    return Path(os.path.abspath(oath_path)).relative_to(root, walk_up=True).as_posix()


def _project_workspace(oaths: list[Path], root: Path) -> OathWorkspace:
    """Parse every discovered oath so references resolve and consumed sections
    are recognised. Parsing runs no step code, so this is cheap."""
    docs = []
    for path in oaths:
        try:
            docs.append(parse(_rel_of(path, root), path.read_text(encoding="utf-8")))
        except OSError:
            continue
    return build_workspace(docs)


def _oath_test_case(
    oath_path: Path,
    root: Path,
    loaded: LoadedSteps,
    module_name: str | None,
    store: Any,
    results: ResultsCollector,
    workspace: OathWorkspace,
    picked: PickedGroup | None = None,
    # varar.config.json's `diagnostics`: the level of each configurable one.
    levels: DiagnosticLevels | None = None,
) -> type[unittest.TestCase]:
    """Build one TestCase subclass for *oath_path*, one method per example."""
    # walk_up: an oath outside the config root (matched via a ../ glob) still
    # gets a stable relative label.
    rel = _rel_of(oath_path, root)
    source = oath_path.read_text(encoding="utf-8")
    # `rel`, not the basename: doc.path is an oath's identity in every port, so
    # a relative reference resolves alike and two same-named oaths in different
    # directories stay distinct (ADR 0016).
    execution_plan = plan_oath(rel, source, loaded.registry, workspace, levels)
    pairs = examples_with_runs(
        execution_plan,
        loaded.create_context,
        RecordingReporter(),
        loaded.release_context,
        lambda path: str(root / path),
    )

    # The sources of every oath this one's steps were spliced in from (ADR
    # 0016). Their hashes go in the run record, so a consumer can tell a stale
    # failure from a live one.
    referenced = {
        path: doc.source
        for path in {
            step.doc_path
            for ex in execution_plan.examples
            for step in ex.steps
            if step.doc_path is not None
        }
        if (doc := workspace.docs.get(path)) is not None
    }

    methods: dict[str, Any] = {"__doc__": rel}
    # The examples the picked group selects (ADR 0020); every other one still
    # gets its method, which skips. A selection file line of this oath that
    # selects nothing fails the oath with one method, the way a diagnostic does.
    try:
        selected = selected_keys(picked, rel, execution_plan.examples)
    except SelectionError as error:
        methods["test_varar_selection"] = _make_diagnostic_method("varar:selection", str(error))
        selected = frozenset()
    seen: dict[str, int] = {}
    seen_names: dict[str, int] = {}
    for example, run in pairs:
        # The example's name is the display name (ADR 0017), same as
        # pytest-varar; method names are the identifier-safe projection of it,
        # suffixed when two names project onto one identifier.
        base = example.name
        # Names are unique per oath, except header-bound rows that repeat
        # across tables — those get the [n] display suffix pytest-varar uses.
        shown = seen_names.get(base, 0)
        seen_names[base] = shown + 1
        display = base if shown == 0 else f"{base}[{shown}]"
        stem = _identifier(base)
        idx = seen.get(stem, 0)
        seen[stem] = idx + 1
        method_name = f"test_{stem}" if idx == 0 else f"test_{stem}_{idx}"
        methods[method_name] = _make_test_method(
            run,
            display,
            source,
            rel,
            example,
            results,
            referenced,
            selected is None or example.key in selected,
        )

    # Every error-severity plan diagnostic — an ambiguous step, a broken
    # reference (ADR 0016) — fails the run as one test method on this oath's
    # class. Such a paragraph plans to no example, so without this the suite
    # would stay green having checked nothing. These methods record no run
    # result: .varar/<oath>.json holds examples only.
    shown_diagnostics: dict[str, int] = {}
    for f in diagnostic_failures(execution_plan, rel):
        idx = shown_diagnostics.get(f.name, 0)
        shown_diagnostics[f.name] = idx + 1
        stem = f"test_{_identifier(f.name)}"
        method_name = stem if idx == 0 else f"{stem}_{idx}"
        methods[method_name] = _make_diagnostic_method(
            f.name if idx == 0 else f"{f.name}[{idx}]", f.message
        )

    # Reconcile drift: a clean run records/updates the baseline; a paragraph
    # that was an example and no longer matches becomes a failing test method
    # (VARAR_UPDATE=1 accepts and re-records instead).
    update = os.environ.get("VARAR_UPDATE") in ("1", "true")
    # A paragraph that became an example since the previous baseline (#120) is
    # reported on stderr when the baseline is rewritten — never gated.
    drifts = reconcile_drift(
        store,
        rel,
        execution_plan.doc,
        execution_plan,
        update=update,
        on_new_example=lambda example: print(
            new_example_notice(rel, example), file=sys.stderr
        ),
    )
    for d in drifts:
        methods[f"test_var_drift_{d.line}"] = _make_drift_method(
            drift_detected(d.name, d.span).message
        )

    cls = type(_identifier(rel), (unittest.TestCase,), methods)
    if module_name is not None:
        cls.__module__ = module_name
    return cls


def _make_test_method(
    run: Callable[[], None],
    display: str,
    source: str,
    rel_path: str,
    example: Any,
    results: ResultsCollector,
    referenced_sources: dict[str, str],
    selected: bool = True,
) -> Callable[[Any], None]:
    # Lines in THIS oath. A step a reference block spliced in from another oath
    # (ADR 0016) contributes none: its line belongs to that document, and a
    # line-wash renderer would decorate an unrelated sentence here.
    lines = tuple(
        dict.fromkeys(
            s.match_span.start_line for s in example.steps if s.doc_path is None
        )
    )

    def record(status: str, failure: Any = None, released: tuple = ()) -> None:
        results.record(
            rel_path,
            source,
            ExampleResult(
                name=example.name,
                status=status,
                lines=lines,
                failure=failure,
                release_failures=released,
            ),
            referenced_sources,
        )

    def test(self: unittest.TestCase) -> None:
        if not selected:
            # Outside the picked group: recorded as skipped, reported with
            # unittest's own skip, and never run.
            record("skipped")
            self.skipTest(SKIP_REASON)
        try:
            run()
        except Exception as err:
            # Recorded here, where the exception is still in hand: to_failure
            # reads the anchor the executor attached to it.
            record("failed", *to_example_failures(err, rel_path, lines[0] if lines else 0))
            results.produce(err)
            if _is_var_diff_error(err):
                # A markdown/return mismatch is a test *failure* (not an
                # error): re-raise as failureException with the rendered,
                # span-anchored message — which lists any release errors
                # after it (ADR 0021). Other exceptions propagate as
                # errors with their traceback (including the "at <step>
                # (<path>:<line>:<col>)" note the core attaches).
                raise self.failureException(render_failure(err, source, rel_path)) from err
            # When releasing the example's state failed too (ADR 0021), every
            # release error is raised beside the example's own failure, in
            # one exception group.
            reported = with_release_failures(err)
            if reported is err:
                raise
            raise reported from None
        record("passed")

    # First docstring line is unittest's shortDescription — verbose output
    # shows the example's real (unsanitized) name next to the method id.
    test.__doc__ = display
    return test


def _make_drift_method(message: str) -> Callable[[Any], None]:
    def test(self: unittest.TestCase) -> None:
        raise self.failureException(message)

    test.__doc__ = "var drift — accept with VARAR_UPDATE=1"
    return test


def _make_diagnostic_method(display: str, message: str) -> Callable[[Any], None]:
    def test(self: unittest.TestCase) -> None:
        raise self.failureException(message)

    # The docstring is unittest's shortDescription, so the failure header names
    # the diagnostic as `varar:diagnostic:<code>`, same as every other port.
    test.__doc__ = display
    return test


def _is_var_diff_error(err: BaseException) -> bool:
    return (
        is_cell_mismatch_error(err)
        or isinstance(err, ReturnShapeError)
        or is_unexpected_pass_error(err)
    )


def _identifier(text: str) -> str:
    """Project arbitrary text onto a valid Python identifier."""
    ident = re.sub(r"\W+", "_", text).strip("_")
    if not ident:
        ident = "example"
    if ident[0].isdigit():
        ident = f"_{ident}"
    return ident
