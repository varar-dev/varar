from __future__ import annotations
import importlib.util
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from varar.registry import _reset_builder, build_registry, context_factory
from varar_core.registry import Registry


@dataclass(frozen=True, slots=True)
class LoadedSteps:
    registry: Registry
    # Creates a step file's state for one example: (step_file, scope) -> state.
    create_context: Callable[..., Any]
    # Releases what that state's factory acquired (ADR 0021):
    # (step_file, state, failure, scope) -> errors.
    release_context: Callable[..., Any] | None = None


def _import_file(path: Path, module_name: str) -> None:
    spec = importlib.util.spec_from_file_location(module_name, path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)


def load_steps(
    step_globs: Sequence[str], root: Path, group: str | None = None
) -> LoadedSteps:
    """Import the step files *step_globs* match. ``group`` is the group the run
    picked (ADR 0020), handed to every state factory on its run context."""
    _reset_builder()
    files: set[Path] = set()
    for g in step_globs:
        files.update(p for p in root.glob(g) if p.is_file())
    for i, path in enumerate(sorted(files)):
        _import_file(path, f"_var_steps_{i}_{path.stem}")
    contexts = context_factory(group)
    return LoadedSteps(
        registry=build_registry(),
        create_context=contexts.create_context,
        release_context=contexts.release_context,
    )
