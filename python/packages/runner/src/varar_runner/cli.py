"""The `var` command-line entry point.

Today it offers a single sub-command, `varar init`, which scaffolds a new
project: a `varar.config.json`, one Markdown oath, and its step definitions.
Oaths then run through pytest (`pytest-varar`) or unittest — there is no
a standalone runner in the Python port; the test framework is the runner.

The scaffold mirrors the TypeScript CLI (`@varar/varar-cli`) byte-for-byte
except for the steps file, so a project started with `varar init` looks the same
in every language. The `deep-thought.md` oath is language-neutral.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path
from typing import Callable

_CONFIG = """{
  "docs": { "include": ["varar/**/*.md"], "exclude": [] },
  "steps": ["tests/varar/**/*.steps.py"]
}
"""

_EXAMPLE_MD = """# Deep Thought

You're really not going to like it.

The answer to the great question of life, the universe and everything is 42.

It was a tough assignment.
"""

_EXAMPLE_STEPS = '''from varar import steps

param, stimulus, sensor = steps()


@sensor("life, the universe and everything is {int}")
def _(state, answer):
    return 42
'''

_FILES: tuple[tuple[str, str], ...] = (
    ("varar.config.json", _CONFIG),
    ("varar/deep-thought.md", _EXAMPLE_MD),
    ("tests/varar/deep_thought.steps.py", _EXAMPLE_STEPS),
)

_USAGE = """varar — scaffold and run Markdown oaths

Usage:
  varar init               scaffold a new project
"""


_GITATTRIBUTES_ENTRY = "varar.lock merge=union"
_GITATTRIBUTES_PRESENT = re.compile(r"^varar\.lock\s+merge=union\s*$", re.MULTILINE)


def run_init(cwd: Path, write: Callable[[str], None]) -> int:
    """Write the scaffold into *cwd*, skipping any file that already exists."""
    for rel, content in _FILES:
        target = cwd / rel
        if target.exists():
            write(f"skipped {rel} (already exists)\n")
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        write(f"created {rel}\n")
    _ensure_gitattributes(cwd, write)
    return 0


def _ensure_gitattributes(cwd: Path, write: Callable[[str], None]) -> None:
    """varar.lock holds one example-producing paragraph per line, so git can
    merge it by keeping both sides' lines; a line left over from the losing
    side reads as a removed paragraph, not drift, and the next run drops it
    (ADR 0017). Creates .gitattributes when there is none, appends the entry
    otherwise, and leaves a file that already has it alone."""
    target = cwd / ".gitattributes"
    if not target.exists():
        target.write_text(f"{_GITATTRIBUTES_ENTRY}\n", encoding="utf-8", newline="")
        write(f"created .gitattributes ({_GITATTRIBUTES_ENTRY})\n")
        return
    source = target.read_text(encoding="utf-8")
    if _GITATTRIBUTES_PRESENT.search(source):
        write("skipped .gitattributes (already merges varar.lock by union)\n")
        return
    sep = "" if source == "" or source.endswith("\n") else "\n"
    target.write_text(f"{source}{sep}{_GITATTRIBUTES_ENTRY}\n", encoding="utf-8", newline="")
    write(f"updated .gitattributes (added {_GITATTRIBUTES_ENTRY})\n")


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    command = args[0] if args else ""
    if command == "init":
        return run_init(Path.cwd(), sys.stdout.write)
    sys.stdout.write(_USAGE)
    return 0 if command in ("", "help", "-h", "--help") else 1


if __name__ == "__main__":
    raise SystemExit(main())
