from __future__ import annotations

import dataclasses
import os
from pathlib import Path

import pytest

from varar_config import read_config
from varar_core.diagnostics import drift_detected
from varar_core.drift import new_example_notice, prune_baselines, reconcile_drift
from varar_core.failure import to_example_failures
from varar_core.result import ExampleResult
from varar_runner.baseline_store import create_file_baseline_store
from varar_core.parse import parse
from varar_core.reference import OathWorkspace, build_workspace
from varar_core.select import SelectionError
from varar_runner.discovery import find_oaths, match_oath
from varar_runner.group import SKIP_REASON, PickedGroup, pick_group, selected_keys
from varar_runner.results import ResultsCollector
from varar_runner.run import (
    RecordingReporter,
    diagnostic_failures,
    examples_with_runs,
    plan_oath,
    with_release_failures,
)
from varar_runner.steps import load_steps
from varar_pytest.fixtures import _active_request, get_active_request, wrap_registry_for_fixtures

_STASH: dict = {}  # keyed by config id → (Config, LoadedSteps, root, store, results)
# keyed by config id → notices for paragraphs that became examples (#120),
# gathered at collection and printed in the terminal summary: output written
# during collection is captured and shown only when collection fails.
_NOTICES: dict[int, list[str]] = {}
# keyed by config id → the group VARAR_GROUP picked (ADR 0020), or None.
_GROUPS: dict[int, PickedGroup | None] = {}


def pytest_addoption(parser: pytest.Parser) -> None:
    parser.addoption(
        "--varar-update",
        action="store_true",
        default=False,
        help="Accept drift and re-record varar.lock (also via VARAR_UPDATE=1).",
    )


def _update_mode(config: pytest.Config) -> bool:
    if config.getoption("--varar-update", default=False):
        return True
    return os.environ.get("VARAR_UPDATE") in ("1", "true")


def pytest_configure(config: pytest.Config) -> None:
    root = Path(config.rootpath)
    cfg = read_config(root)
    oaths = find_oaths(cfg.docs_include, cfg.docs_exclude, root)
    oath_paths = [p.relative_to(root).as_posix() for p in oaths]
    # The group VARAR_GROUP picked (ADR 0020). An undeclared group, a missing
    # selection file, or a selection file line naming no discovered oath fails
    # the run here, before any example runs. Lines naming a discovered oath are
    # checked when that oath is collected.
    try:
        picked = pick_group(root, cfg, oath_paths)
    except (ValueError, SelectionError) as error:
        raise pytest.UsageError(str(error)) from None
    _GROUPS[id(config)] = picked
    loaded = load_steps(cfg.steps, root, picked.name if picked is not None else None)
    wrapped_registry = wrap_registry_for_fixtures(loaded.registry, get_active_request)
    loaded = dataclasses.replace(loaded, registry=wrapped_registry)
    store = create_file_baseline_store(root)
    # Whether a section is a standalone example depends on whether another oath
    # references it (ADR 0016) — whole-project knowledge, built here from the
    # config globs for the same reason baseline pruning is: `pytest one_dir/`
    # is a filtered view, and planning against it would run a consumed section
    # as an example of its own.
    workspace = _project_workspace(oaths, root)
    # A group run's results go under .varar/<group>/, beside the full run's.
    results = ResultsCollector(picked.name if picked is not None else None)
    _STASH[id(config)] = (cfg, loaded, root, store, results, workspace)

    # Drop baselines for oaths the config no longer discovers. Reconciliation is
    # per-oath and never sees a path that has gone, so the lock would otherwise
    # accumulate dead entries forever (#70). Once per run, here rather than in
    # OathFile.collect, and keyed off the config globs — NOT the files pytest
    # happened to collect, since `pytest tests/one_dir/` is a filtered view and
    # pruning against it would delete live baselines.
    prune_baselines(
        store,
        oath_paths,
        update=_update_mode(config),
    )


def _project_workspace(oaths, root: Path) -> OathWorkspace:
    """Parse every discovered oath so references resolve and consumed sections
    are recognised. Parsing runs no step code, so this is cheap."""
    docs = []
    for path in oaths:
        try:
            docs.append(parse(_oath_path(path, root), path.read_text(encoding="utf-8")))
        except OSError:
            continue
    return build_workspace(docs)


def pytest_sessionfinish(session: pytest.Session) -> None:
    """Persist every oath's results for the language server (ADR 0014).

    End of run is the first moment an oath's examples are all in, and the file
    is written whether they passed or failed — a stale one would keep a
    diagnostic on screen that the run has just cleared.
    """
    stashed = _STASH.get(id(session.config))
    if stashed is None:
        return
    _cfg, _loaded, root, _store, results, _workspace = stashed
    results.write_all(root)


def pytest_terminal_summary(terminalreporter, exitstatus, config: pytest.Config) -> None:
    """Print one line per paragraph that became an example when its oath's
    baseline was rewritten (#120). Informational only — never gates."""
    for notice in _NOTICES.get(id(config), ()):
        terminalreporter.write_line(notice)


def pytest_unconfigure(config: pytest.Config) -> None:
    _STASH.pop(id(config), None)
    _NOTICES.pop(id(config), None)
    _GROUPS.pop(id(config), None)


def _referenced_sources(execution_plan, workspace) -> dict[str, str]:
    """The sources of every oath this one's steps were spliced in from (ADR
    0016). Their hashes go in the run record, so a consumer can tell a stale
    failure from a live one."""
    paths = {
        step.doc_path
        for example in execution_plan.examples
        for step in example.steps
        if step.doc_path is not None
    }
    return {p: doc.source for p in paths if (doc := workspace.docs.get(p)) is not None}


def _oath_path(path: Path, root: Path) -> str:
    """The oath's POSIX path relative to the workspace root — its identity in
    varar.lock and in .varar/<oath_path>.json alike."""
    try:
        return path.relative_to(root).as_posix()
    except ValueError:
        return path.name


def pytest_collect_file(file_path: Path, parent: pytest.Collector):
    if file_path.suffix != ".md":
        return None
    cfg, _loaded, root, _store, _results, _workspace = _STASH[id(parent.config)]
    if not match_oath(file_path, cfg.docs_include, cfg.docs_exclude, root):
        return None
    return OathFile.from_parent(parent, path=file_path)


class OathFile(pytest.File):
    def collect(self):
        cfg, loaded, root, store, results, workspace = _STASH[id(self.config)]
        source = self.path.read_text(encoding="utf-8")
        # The oath's workspace-relative POSIX path, not its basename: doc.path
        # is an oath's identity in every port (ADR 0016).
        execution_plan = plan_oath(
            _oath_path(self.path, root), source, loaded.registry, workspace, cfg.diagnostics
        )
        pairs = examples_with_runs(
            execution_plan,
            loaded.create_context,
            RecordingReporter(),
            loaded.release_context,
            lambda path: str(root / path),
        )
        # The examples the picked group selects (ADR 0020); every other one is
        # collected all the same and reported with pytest's own skip. A
        # selection file line of this oath that selects nothing fails the oath
        # with one item, the way a diagnostic does.
        try:
            selected = selected_keys(
                _GROUPS.get(id(self.config)),
                _oath_path(self.path, root),
                execution_plan.examples,
            )
        except SelectionError as error:
            yield DiagnosticItem.from_parent(
                self, name="varar:selection", message=str(error), line=1
            )
            selected = frozenset()
        seen: dict[str, int] = {}
        for example, run in pairs:
            # The example's name is the item name (ADR 0017): its innermost
            # heading, or `heading › first sentence` when examples share it.
            # Names are unique per oath, except header-bound rows that repeat
            # across tables — the [n] suffix keeps those node IDs apart.
            base = example.name
            idx = seen.get(base, 0)
            seen[base] = idx + 1
            name = base if idx == 0 else f"{base}[{idx}]"
            yield OathItem.from_parent(
                self,
                name=name,
                example=example,
                run=run,
                source=source,
                oath_path=_oath_path(self.path, root),
                results=results,
                referenced_sources=_referenced_sources(execution_plan, workspace),
                selected=selected is None or example.key in selected,
            )

        # Every error-severity plan diagnostic — an ambiguous step, a broken
        # reference (ADR 0016) — fails the run as one item in this oath's own
        # collection. Such a paragraph plans to no example, so without this the
        # suite would stay green having checked nothing. These items record no
        # run result: .varar/<oath>.json holds examples only.
        shown: dict[str, int] = {}
        for f in diagnostic_failures(execution_plan, _oath_path(self.path, root)):
            idx = shown.get(f.name, 0)
            shown[f.name] = idx + 1
            yield DiagnosticItem.from_parent(
                self,
                name=f.name if idx == 0 else f"{f.name}[{idx}]",
                message=f.message,
                line=f.line,
            )

        # Reconcile drift against varar.lock: a clean run records/updates the
        # baseline; a paragraph that was an example and no longer matches any
        # step yields a failing item (unless --varar-update / VARAR_UPDATE accepts).
        oath_path = _oath_path(self.path, root)
        drifts = reconcile_drift(
            store,
            oath_path,
            execution_plan.doc,
            execution_plan,
            update=_update_mode(self.config),
            on_new_example=lambda example: _NOTICES.setdefault(id(self.config), []).append(
                new_example_notice(oath_path, example)
            ),
        )
        for d in drifts:
            yield DriftItem.from_parent(
                self,
                name=f"varar:drift:{d.line}",
                message=drift_detected(d.name, d.span).message,
                line=d.line,
            )


class DriftItem(pytest.Item):
    """A failing item for a drifted paragraph — the pytest surface of the
    drift gate. Accept it with --varar-update / VARAR_UPDATE=1."""

    def __init__(self, *, message, line, **kw):
        super().__init__(**kw)
        self._message = message
        self._line = line

    def runtest(self) -> None:
        raise AssertionError(self._message)

    def repr_failure(self, excinfo: object) -> str:
        return self._message

    def reportinfo(self):
        return self.path, self._line - 1, self.name


class DiagnosticItem(DriftItem):
    """A failing item for an error-severity plan diagnostic (ADR 0016): an
    authoring mistake, fixed in the Markdown or the steps — no update mode
    accepts it."""


class OathItem(pytest.Item):
    def __init__(
        self,
        *,
        example,
        run,
        source,
        oath_path,
        results,
        referenced_sources=None,
        selected=True,
        **kw,
    ):
        super().__init__(**kw)
        # False when the run picked a group this example is not in (ADR 0020).
        self._selected = selected
        self._example = example
        self._run = run
        self._source = source
        self._oath_path = oath_path
        self._results = results
        # The OTHER documents this example's steps were spliced in from (ADR
        # 0016), so the run record can hash them.
        self._referenced_sources = referenced_sources or {}
        self._token = None

    def setup(self) -> None:
        from _pytest.fixtures import TopRequest

        fm = self.session._fixturemanager
        self._fixtureinfo = fm.getfixtureinfo(node=self, func=None, cls=None)
        self.fixturenames = self._fixtureinfo.names_closure
        self.funcargs: dict = {}
        self._request = TopRequest(self, _ispytest=True)  # type: ignore[arg-type]
        self._token = _active_request.set(self._request)

    def runtest(self) -> None:
        # The example result is recorded here, where the error object is still
        # in hand — pytest's report carries only rendered text by the time the
        # session ends, and to_failure needs the exception itself to read the
        # anchor the executor attached to it.
        # Lines in THIS oath. A step a reference block spliced in from another
        # oath (ADR 0016) contributes none: its line belongs to that document,
        # and a line-wash renderer would decorate an unrelated sentence here.
        lines = tuple(
            dict.fromkeys(
                s.match_span.start_line
                for s in self._example.steps
                if s.doc_path is None
            )
        )
        if not self._selected:
            # Outside the picked group: recorded as skipped, reported with
            # pytest's own skip, and never run.
            self._results.record(
                self._oath_path,
                self._source,
                ExampleResult(name=self._example.name, status="skipped", lines=lines),
                self._referenced_sources,
            )
            pytest.skip(SKIP_REASON)
        try:
            self._run()
        except BaseException as error:
            failure, released = to_example_failures(
                error, self._oath_path, lines[0] if lines else 0
            )
            self._results.produce(error)
            self._results.record(
                self._oath_path,
                self._source,
                ExampleResult(
                    name=self._example.name,
                    status="failed",
                    lines=lines,
                    failure=failure,
                    release_failures=released,
                ),
                self._referenced_sources,
            )
            # When releasing the example's state failed too (ADR 0021), every
            # release error is raised beside the example's own failure, in one
            # exception group.
            reported = with_release_failures(error)
            if reported is error:
                raise
            raise reported from None
        self._results.record(
            self._oath_path,
            self._source,
            ExampleResult(name=self._example.name, status="passed", lines=lines),
            self._referenced_sources,
        )

    def teardown(self) -> None:
        if self._token is not None:
            _active_request.reset(self._token)
            self._token = None

    def repr_failure(self, excinfo: object) -> str:
        from varar_runner.render import render_failure

        return render_failure(excinfo.value, self._source, str(self.path))  # type: ignore[union-attr]

    def reportinfo(self):
        return self.path, self._example.span.start_line - 1, self.name
