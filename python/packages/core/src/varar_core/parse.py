"""parse.py — port of typescript/packages/core/src/parse.ts.

Combines scan + structure into the top-level parse function.
"""

from __future__ import annotations

from varar_core.ast import Doc
from varar_core.scanner import scan
from varar_core.span import index
from varar_core.structurer import structure


def parse(path: str, source: str) -> Doc:
    """Parse *source* into a Doc: scan blocks then group them into Examples."""
    # One span index for the whole parse: every span the scanner and the
    # structurer take is a binary search in it, not a walk from the start.
    idx = index(source)
    return structure(path, source, scan(source, idx), idx)
