"""comparator.py — port of typescript/packages/core/src/comparator.ts.

The comparator port (ADR 0023). Varar compares no images itself: a project
registers a comparator for a media type, and the core hands it the image the
oath points at and whatever the sensor returned, untouched. Pure — the core
opens no file; the comparator does all the reading.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Callable, Optional, Protocol, Sequence

from varar_core.cell_diff import CellMismatch, Difference, FileContent, Side
from varar_core.media_type import extension_of
from varar_core.span import Span


@dataclass(frozen=True, slots=True)
class ImageReference:
    """The image an oath points at, as a comparator gets it.

    ``target`` is what the oath says; ``path`` is the file to read — the shell
    resolved it; ``media_type`` comes from the file name.
    """

    target: str
    path: str
    media_type: str
    alt: str
    title: Optional[str] = None


class ImageContent(Protocol):
    """An image a comparator hands back: what it is, and its bytes."""

    media_type: str
    bytes: bytes


class ImageMismatch(Protocol):
    """A comparator's answer when the two images differ.

    ``actual`` is the image the sensor returned, as a file Varar can write — it
    is what the image in the oath would have to become. ``difference`` is an
    optional picture of how the two differ.

    The core reads an answer by its attributes, so it defines no class an
    author would have to import from it: the authoring package has the ones
    they construct.
    """

    summary: str
    actual: ImageContent
    difference: Optional[ImageContent]


# Answers None when the two are the same image, an ImageMismatch when not. May
# be ``async def``.
Comparator = Callable[[ImageReference, Any], Any]


@dataclass(frozen=True, slots=True)
class ComparatorRegistration:
    """A comparator as a step file registered it: the media type (``image/png``)
    or whole type (``image/*``) it compares, and where."""

    media_type: str
    compare: Comparator
    source_file: Optional[str] = None
    source_line: Optional[int] = None


class ComparatorError(Exception):
    """The project's comparator wiring is wrong: none registered for the media
    type, an image that is not a file in the project, an answer that is no
    answer. An author mistake, not a difference between two images."""


_MEDIA_TYPE_PATTERN = re.compile(
    r"^[a-z0-9][a-z0-9!#$&^_.+-]*/(\*|[a-z0-9][a-z0-9!#$&^_.+-]*)$"
)


def is_media_type_pattern(pattern: str) -> bool:
    return _MEDIA_TYPE_PATTERN.match(pattern) is not None


def find_comparator(
    comparators: Sequence[ComparatorRegistration],
    media_type: str,
) -> Optional[ComparatorRegistration]:
    """The comparator for a media type: the exact one, else the whole type's."""
    wildcard = f"{media_type[: media_type.find('/')]}/*"
    exact = next((c for c in comparators if c.media_type == media_type), None)
    if exact is not None:
        return exact
    return next((c for c in comparators if c.media_type == wildcard), None)


IMAGE_LABEL = "image"


@dataclass(frozen=True, slots=True)
class ImageFile:
    """The expected side of an image cell: the file in the oath, which nobody
    has read."""

    path: str
    media_type: str


def image_mismatch(
    answer: Any,
    expected: ImageReference,
    cell_path: str,
    cell_span: Span,
    comparator: ComparatorRegistration,
    oath_path: str,
) -> Optional[CellMismatch]:
    """Turn a comparator's answer into the cell it describes, or None when the
    comparator found no difference.

    The executor calls the comparator (it may be a coroutine, which the
    executor drives); everything after the call is here, and pure.
    """
    if answer is None:
        return None
    summary = getattr(answer, "summary", None)
    answered = getattr(answer, "actual", None)
    pictured = getattr(answer, "difference", None)
    if (
        not isinstance(summary, str)
        or not _is_content(answered)
        or (pictured is not None and not _is_content(pictured))
    ):
        raise ComparatorError(
            f"the comparator for {comparator.media_type} must answer None, or an "
            "ImageMismatch(summary, actual, difference) where `actual` and "
            "`difference` are ImageContent(media_type, bytes)"
        )

    def file(role: str, content: ImageContent) -> FileContent:
        return FileContent(
            path=produced_path(oath_path, cell_span, role, content.media_type),
            media_type=content.media_type,
            bytes=bytes(content.bytes),
        )

    actual = file("actual", answered)
    return CellMismatch(
        label=IMAGE_LABEL,
        span=cell_span,
        expected=Side(
            value=ImageFile(path=cell_path, media_type=expected.media_type),
            text=expected.target,
        ),
        actual=Side(value=actual, text=actual.path),
        difference=Difference(
            summary=summary,
            file=None if pictured is None else file("difference", pictured),
        ),
    )


def no_comparator_error(expected: ImageReference) -> ComparatorError:
    return ComparatorError(
        f"no comparator is registered for {expected.media_type} ({expected.target}): "
        "Varar compares no images itself, so the project registers one"
    )


def _is_content(value: Any) -> bool:
    return isinstance(getattr(value, "media_type", None), str) and isinstance(
        getattr(value, "bytes", None), (bytes, bytearray)
    )


def produced_path(oath_path: str, span: Span, role: str, media_type: str) -> str:
    """Where a file the run produces goes, relative to the project."""
    return f".varar/artifacts/{oath_path}/{span.start_line}-{role}.{extension_of(media_type)}"
