from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, Union

from varar_core.span import Span


# Maps a block-text offset to its source offset. Block text is the raw
# source minus BLOCK markers only (list bullets, blockquote `>` prefixes),
# so a paragraph or list item has a single entry and a blockquote one entry
# per quoted line. Inline markup is never stripped.
@dataclass(frozen=True, slots=True)
class SegmentOffset:
    text_offset: int
    source_offset: int


@dataclass(frozen=True, slots=True)
class Heading:
    kind: str = "heading"
    level: int = 0
    text: str = ""
    span: Span | None = None

    def __post_init__(self) -> None:
        if self.span is None:
            raise TypeError("span is required")


@dataclass(frozen=True, slots=True)
class Paragraph:
    kind: str = "paragraph"
    text: str = ""
    span: Span | None = None
    segment_map: tuple[SegmentOffset, ...] = ()

    def __post_init__(self) -> None:
        if self.span is None:
            raise TypeError("span is required")


@dataclass(frozen=True, slots=True)
class ListItem:
    kind: str = "list_item"
    text: str = ""
    span: Span | None = None
    segment_map: tuple[SegmentOffset, ...] = ()
    ordered: bool = False
    marker_span: Span | None = None

    def __post_init__(self) -> None:
        if self.span is None:
            raise TypeError("span is required")
        if self.marker_span is None:
            raise TypeError("marker_span is required")


@dataclass(frozen=True, slots=True)
class Blockquote:
    kind: str = "blockquote"
    text: str = ""
    span: Span | None = None
    segment_map: tuple[SegmentOffset, ...] = ()

    def __post_init__(self) -> None:
        if self.span is None:
            raise TypeError("span is required")


@dataclass(frozen=True, slots=True)
class Row:
    cells: tuple[str, ...] = ()
    cell_spans: tuple[Span, ...] = ()
    span: Span | None = None

    def __post_init__(self) -> None:
        if self.span is None:
            raise TypeError("span is required")


@dataclass(frozen=True, slots=True)
class Table:
    kind: str = "table"
    span: Span | None = None
    header: Row | None = None
    rows: tuple[Row, ...] = ()

    def __post_init__(self) -> None:
        if self.span is None:
            raise TypeError("span is required")
        if self.header is None:
            raise TypeError("header is required")


@dataclass(frozen=True, slots=True)
class Fence:
    kind: str = "fence"
    span: Span | None = None
    info: str = ""
    body: str = ""
    body_span: Span | None = None

    def __post_init__(self) -> None:
        if self.span is None:
            raise TypeError("span is required")
        if self.body_span is None:
            raise TypeError("body_span is required")


@dataclass(frozen=True, slots=True)
class Image:
    """A paragraph that is nothing but one image (ADR 0023): the slot of the
    step before it. ``target`` is the destination as written, without ``<…>``;
    ``target_span`` is where it sits in the source.
    """

    kind: str = "image"
    span: Span | None = None
    alt: str = ""
    target: str = ""
    target_span: Span | None = None
    title: str | None = None

    def __post_init__(self) -> None:
        if self.span is None:
            raise TypeError("span is required")
        if self.target_span is None:
            raise TypeError("target_span is required")


@dataclass(frozen=True, slots=True)
class ThematicBreak:
    kind: str = "thematic_break"
    span: Span | None = None

    def __post_init__(self) -> None:
        if self.span is None:
            raise TypeError("span is required")


# An HTML comment block (ADR 0020): a line that starts with `<!--` (after up
# to three spaces) opens it, and the line holding `-->` ends it, as in
# CommonMark. It is not prose, not a delimiter, and never part of a
# neighbouring paragraph. `text` is what sits between `<!--` and `-->`.
@dataclass(frozen=True, slots=True)
class Comment:
    kind: str = "comment"
    text: str = ""
    span: Span | None = None

    def __post_init__(self) -> None:
        if self.span is None:
            raise TypeError("span is required")


Block = Union[
    Heading, Paragraph, ListItem, Blockquote, Table, Fence, Image, ThematicBreak, Comment
]


# A comment whose whole content is `@name` tokens (ADR 0020), and what the
# block after it made it tag:
# - `oath`: it sits above the oath's first heading, so every example carries it;
# - `section`: the heading after it, with its subsections;
# - `example`: the candidate after it — `example` is its index in `examples`;
# - `nothing`: anything else followed it, or nothing did.
TagTarget = Literal["oath", "section", "example", "nothing"]


@dataclass(frozen=True, slots=True)
class TagComment:
    tags: tuple[str, ...]
    span: Span
    target: TagTarget
    example: int | None = None


@dataclass(frozen=True, slots=True)
class Example:
    scope_stack: tuple[str, ...] = ()
    span: Span | None = None
    body: tuple[Block, ...] = ()
    # True when a heading or thematic break (`---`) sits between this candidate
    # and the previous one — i.e. a syntactic delimiter separates them (also true
    # for the first candidate). The planner uses it to decide grouping: a matching
    # candidate with this false merges into the open example rather than starting
    # a new one. See ADR 0012.
    preceded_by_delimiter: bool = True
    # The tags this candidate carries (ADR 0020): its own tag comment's, its
    # enclosing sections', and the oath's — sorted, de-duplicated.
    tags: tuple[str, ...] = ()

    def __post_init__(self) -> None:
        if self.span is None:
            raise TypeError("span is required")


@dataclass(frozen=True, slots=True)
class Doc:
    path: str = ""
    source: str = ""
    examples: tuple[Example, ...] = ()
    orphan_attachments: tuple[Union[Table, Fence, Image], ...] = ()
    # Every heading in the document, in source order — the same blocks the
    # scanner produced. The planner reads them to tell whether a reference's
    # anchor names exactly one heading (ADR 0016).
    headings: tuple[Heading, ...] = ()
    # Every tag comment, in order, with what it tags (ADR 0020).
    tag_comments: tuple[TagComment, ...] = ()
