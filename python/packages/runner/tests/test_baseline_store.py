"""The filesystem BaselineStore: varar.lock, with the ADR 0017 migration from
a version 2 varar.lock.json."""
from pathlib import Path

from varar_runner.baseline_store import create_file_baseline_store


def test_no_lock_reads_as_no_baseline(tmp_path: Path) -> None:
    assert create_file_baseline_store(tmp_path).read() is None


def test_reads_varar_lock_in_preference_to_a_legacy_lock_json(tmp_path: Path) -> None:
    (tmp_path / "varar.lock").write_text("new", encoding="utf-8")
    (tmp_path / "varar.lock.json").write_text("old", encoding="utf-8")
    assert create_file_baseline_store(tmp_path).read() == "new"


def test_falls_back_to_a_legacy_lock_json_while_it_is_the_only_lock(tmp_path: Path) -> None:
    (tmp_path / "varar.lock.json").write_text("old", encoding="utf-8")
    assert create_file_baseline_store(tmp_path).read() == "old"


def test_a_write_writes_varar_lock_and_deletes_the_legacy_lock_json(tmp_path: Path) -> None:
    (tmp_path / "varar.lock.json").write_text("old", encoding="utf-8")
    create_file_baseline_store(tmp_path).write("new\n")
    assert (tmp_path / "varar.lock").read_bytes() == b"new\n"
    assert not (tmp_path / "varar.lock.json").exists()
