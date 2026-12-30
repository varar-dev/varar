"""What a comparator answers with (ADR 0023).

Varar compares no images itself: a project registers a comparator with
``varar.comparator``, and when the two images differ it answers with an
``ImageMismatch``.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Optional


@dataclass(frozen=True, slots=True)
class ImageContent:
    """An image a comparator hands back: its media type, and its bytes."""

    media_type: str
    bytes: bytes


@dataclass(frozen=True, slots=True)
class ImageMismatch:
    """A comparator's answer when the two images differ.

    ``summary`` says how, in words. ``actual`` is the image the sensor
    returned — what the image in the oath would have to become; Varar writes it
    under ``.varar/artifacts/``. ``difference`` is an optional picture of how
    the two differ, written beside it.
    """

    summary: str
    actual: ImageContent
    difference: Optional[ImageContent] = None
