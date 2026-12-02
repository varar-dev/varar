from pathlib import Path

from varar_runner.cli import run_init


def _capture() -> tuple[list[str], object]:
    lines: list[str] = []
    return lines, lines.append


def test_init_scaffolds_the_three_files(tmp_path: Path) -> None:
    lines, write = _capture()
    exit_code = run_init(tmp_path, write)

    assert exit_code == 0
    assert (tmp_path / "varar.config.json").exists()
    assert (tmp_path / "varar/deep-thought.md").exists()
    steps = (tmp_path / "tests/varar/deep_thought.steps.py").read_text(encoding="utf-8")
    assert "from varar import steps" in steps
    assert "@sensor" in steps
    assert all(line.startswith("created ") for line in lines)


def test_init_skips_existing_files(tmp_path: Path) -> None:
    (tmp_path / "varar.config.json").write_text("{}\n", encoding="utf-8")
    lines, write = _capture()

    run_init(tmp_path, write)

    assert (tmp_path / "varar.config.json").read_text(encoding="utf-8") == "{}\n"
    assert any("skipped varar.config.json" in line for line in lines)


# ADR 0017: varar.lock merges by union, so init sets that up — creating
# .gitattributes when the project has none, appending when it has one.
def test_init_creates_gitattributes_with_a_union_merge_for_varar_lock(tmp_path: Path) -> None:
    lines, write = _capture()
    run_init(tmp_path, write)

    gitattributes = tmp_path / ".gitattributes"
    assert gitattributes.read_text(encoding="utf-8") == "varar.lock merge=union\n"
    assert "created .gitattributes (varar.lock merge=union)\n" in lines


def test_init_appends_the_union_merge_to_an_existing_gitattributes_once(tmp_path: Path) -> None:
    gitattributes = tmp_path / ".gitattributes"
    gitattributes.write_text("*.png binary", encoding="utf-8")
    _, write = _capture()

    run_init(tmp_path, write)
    assert gitattributes.read_text(encoding="utf-8") == "*.png binary\nvarar.lock merge=union\n"

    # Idempotent: a second run leaves the file exactly as it is.
    lines, write = _capture()
    run_init(tmp_path, write)
    assert gitattributes.read_text(encoding="utf-8") == "*.png binary\nvarar.lock merge=union\n"
    assert any("skipped .gitattributes" in line for line in lines)


def test_init_does_not_touch_prettierignore(tmp_path: Path) -> None:
    (tmp_path / ".prettierignore").write_text("dist\n", encoding="utf-8")
    _, write = _capture()

    run_init(tmp_path, write)

    assert (tmp_path / ".prettierignore").read_text(encoding="utf-8") == "dist\n"
