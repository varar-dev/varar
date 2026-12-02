"""baseline_store.py — the Node/CLI-equivalent filesystem BaselineStore.

The committed drift baseline lives at the project root as varar.lock (ADR 0017).
A version 2 varar.lock.json is read only while varar.lock is absent, and the
first write deletes it. The core owns the format (parse_lock_file reads both);
this adapter only reads and writes the raw text.
"""
from __future__ import annotations

from pathlib import Path

from varar_core.drift import LEGACY_LOCK_FILE_NAME, LOCK_FILE_NAME


def lock_path(root: Path | str) -> Path:
    """Where the committed baseline lives."""
    return Path(root) / LOCK_FILE_NAME


def legacy_lock_path(root: Path | str) -> Path:
    """Where a version 2 baseline lived, read during migration only."""
    return Path(root) / LEGACY_LOCK_FILE_NAME


def read_lock_text(root: Path | str) -> str | None:
    """varar.lock, else a legacy varar.lock.json being migrated, else None (no
    baseline yet)."""
    for path in (lock_path(root), legacy_lock_path(root)):
        if path.exists():
            return path.read_text(encoding="utf-8")
    return None


def write_lock_text(root: Path | str, contents: str) -> None:
    """Write varar.lock, and retire a legacy varar.lock.json so the project is
    left with exactly one baseline."""
    path = lock_path(root)
    path.parent.mkdir(parents=True, exist_ok=True)
    # newline="" keeps "\n" line endings on every platform: the lock is
    # byte-identical across ports and operating systems.
    path.write_text(contents, encoding="utf-8", newline="")
    legacy_lock_path(root).unlink(missing_ok=True)


class FileBaselineStore:
    def __init__(self, root: Path | str) -> None:
        self._root = Path(root)

    def read(self) -> str | None:
        return read_lock_text(self._root)

    def write(self, contents: str) -> None:
        write_lock_text(self._root, contents)


def create_file_baseline_store(root: Path | str) -> FileBaselineStore:
    return FileBaselineStore(root)
