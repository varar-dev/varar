"""ADR 0020's shell half: VARAR_GROUP, resolving a group, and the selection.

Port of typescript/packages/runner/tests/group.test.ts.
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import pytest

from varar_config import Config, FileSelector, GlobSelector, TagSelector
from varar_core.select import FileSelection, GlobSelection, SelectionError, TagSelection
from varar_runner.group import (
    PickedGroup,
    group_from_env,
    pick_group,
    resolve_group,
    selected_keys,
    selection_file_share,
    stray_lines,
)
from varar_runner.results import result_file_path


def test_varar_group_unset_or_empty_picks_no_group() -> None:
    assert group_from_env({}) is None
    assert group_from_env({"VARAR_GROUP": ""}) is None
    assert group_from_env({"VARAR_GROUP": "browser"}) == "browser"


def test_an_undeclared_group_names_the_declared_ones() -> None:
    with pytest.raises(ValueError) as none:
        resolve_group(Path("/x"), Config(), "nope", [])
    assert str(none.value) == (
        "VARAR_GROUP=nope names no group in varar.config.json (it declares no groups)"
    )
    cfg = Config(groups={"sql": TagSelector(tags=("a",)), "browser": TagSelector(tags=("b",))})
    with pytest.raises(ValueError) as some:
        resolve_group(Path("/x"), cfg, "nope", [])
    assert str(some.value) == (
        "VARAR_GROUP=nope names no group in varar.config.json (declared: browser, sql)"
    )


def test_a_glob_group_selects_only_discovered_oaths_its_globs_match(tmp_path: Path) -> None:
    (tmp_path / "varar/sql").mkdir(parents=True)
    for rel in ("varar/sql/a.md", "varar/sql/wip.md", "varar/b.md"):
        (tmp_path / rel).write_text("", encoding="utf-8")
    cfg = Config(groups={"sql": GlobSelector(include=("varar/sql/**",))})
    selector = resolve_group(tmp_path, cfg, "sql", ["varar/sql/a.md", "varar/b.md"])
    assert selector == GlobSelection(oath_paths=("varar/sql/a.md",))


def test_a_file_group_reads_its_selection_file_and_a_missing_one_is_an_error(
    tmp_path: Path,
) -> None:
    (tmp_path / "b.select").write_text("varar/a.md\n", encoding="utf-8")
    cfg = Config(groups={"browser": FileSelector(path="b.select")})
    assert resolve_group(tmp_path, cfg, "browser", []) == FileSelection(
        path="b.select", text="varar/a.md\n"
    )
    gone = Config(groups={"x": FileSelector(path="gone.select")})
    with pytest.raises(ValueError, match='gone.select: the selection file of group "x" does not exist'):
        resolve_group(tmp_path, gone, "x", [])


def test_a_tag_group_resolves_to_its_tags() -> None:
    cfg = Config(groups={"smoke": TagSelector(tags=("smoke", "fast"))})
    assert resolve_group(Path("/x"), cfg, "smoke", []) == TagSelection(tags=("smoke", "fast"))


def test_an_oaths_share_of_a_selection_file_keeps_its_own_lines_at_their_line_numbers() -> None:
    text = "# c\nvarar/a.md\tA\nvarar/b.md\nvarar/gone.md\n"
    assert selection_file_share(text, "varar/a.md") == "\nvarar/a.md\tA\n\n\n"
    assert stray_lines(text, ["varar/a.md", "varar/b.md"]) == "\n\n\nvarar/gone.md\n"


def test_a_group_run_writes_its_result_under_its_group() -> None:
    assert result_file_path(Path("/p"), "varar/a.md", "browser") == Path(
        "/p/.varar/browser/varar/a.md.json"
    )
    assert result_file_path(Path("/p"), "varar/a.md") == Path("/p/.varar/varar/a.md.json")


def test_pick_group_reads_the_environment_and_fails_on_a_stray_selection_line(
    tmp_path: Path,
) -> None:
    cfg = Config(groups={"smoke": TagSelector(tags=("smoke",)), "f": FileSelector(path="f.select")})
    assert pick_group(tmp_path, cfg, [], {}) is None
    assert pick_group(tmp_path, cfg, [], {"VARAR_GROUP": "smoke"}) == PickedGroup(
        name="smoke", selector=TagSelection(tags=("smoke",))
    )
    (tmp_path / "f.select").write_text("varar/a.md\nvarar/gone.md\n", encoding="utf-8")
    with pytest.raises(SelectionError, match="f.select:2: no example is in varar/gone.md"):
        pick_group(tmp_path, cfg, ["varar/a.md"], {"VARAR_GROUP": "f"})


@dataclass(frozen=True)
class _Example:
    key: str
    tags: tuple[str, ...] = ()


def test_selected_keys_picks_from_one_oath_with_its_share_of_the_selection_file() -> None:
    examples = [_Example("A", ("smoke",)), _Example("B")]
    assert selected_keys(None, "varar/a.md", examples) is None
    tag = PickedGroup(name="smoke", selector=TagSelection(tags=("smoke",)))
    assert selected_keys(tag, "varar/a.md", examples) == frozenset({"A"})
    # The other oath's line is not this oath's business.
    file = PickedGroup(
        name="f", selector=FileSelection(path="f.select", text="varar/a.md\tB\nvarar/b.md\n")
    )
    assert selected_keys(file, "varar/a.md", examples) == frozenset({"B"})
    missing = PickedGroup(name="f", selector=FileSelection(path="f.select", text="varar/a.md\tC\n"))
    with pytest.raises(SelectionError, match='f.select:1: no example in varar/a.md has the key "C"'):
        selected_keys(missing, "varar/a.md", examples)
