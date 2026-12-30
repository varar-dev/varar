"""media_type.py — port of typescript/packages/core/src/media-type.ts.

What an image block's target says about the image (ADR 0023): whether it is a
file beside the oath, and its media type, read off the extension from one fixed
table. Pure: no file is opened.
"""
from __future__ import annotations

import re

_BY_EXTENSION: tuple[tuple[str, str], ...] = (
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("avif", "image/avif"),
    ("svg", "image/svg+xml"),
    ("bmp", "image/bmp"),
    ("tif", "image/tiff"),
    ("tiff", "image/tiff"),
)

# A scheme (``https:``), a path from the root, or a Windows path: none of them
# is a file relative to the oath.
_NOT_RELATIVE = re.compile(r"^([a-z][a-z0-9+.-]*:|/|\\)", re.IGNORECASE)


def is_relative_file(target: str) -> bool:
    return target != "" and _NOT_RELATIVE.match(target) is None


def media_type_of(target: str) -> str | None:
    name = target[target.rfind("/") + 1 :]
    dot = name.rfind(".")
    if dot <= 0:
        return None
    extension = name[dot + 1 :].lower()
    return next((m for e, m in _BY_EXTENSION if e == extension), None)


def extension_of(media_type: str) -> str:
    """The extension a produced file of this media type gets; ``bin`` for one
    the table does not hold."""
    return next((e for e, m in _BY_EXTENSION if m == media_type.lower()), "bin")
