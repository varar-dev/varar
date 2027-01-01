"""scanner.py — markdown block scanner.

Port of typescript/packages/core/src/scanner.ts.

UTF-16 rule: all offsets (start_offset/end_offset in RawLine and Span) count
UTF-16 code units, matching TypeScript's String.charCodeAt / String.length
conventions.  split_lines advances by utf16_len(line_text) + 1 for each \\n.
Where scanner.ts uses line.text.indexOf(rawText) to locate text within a line,
Python uses str.find and then converts the code-point index to a UTF-16 delta
via to_utf16_offset before adding to the (UTF-16) line.start_offset.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from varar_core.ast import (
    Block,
    Blockquote,
    Comment,
    Fence,
    Heading,
    Image,
    ListItem,
    Paragraph,
    Row,
    SegmentOffset,
    Table,
    ThematicBreak,
)
from varar_core.span import SourceIndex, index, slice_at, span_at, to_utf16_offset, utf16_len
from varar_core.table_cells import column_count, parse_row_cells


# ── Public types ──────────────────────────────────────────────────────────────

@dataclass(frozen=True, slots=True)
class RawLine:
    text: str
    start_offset: int
    end_offset: int


# ── Regexes (verbatim port of the TS constants) ───────────────────────────────

THEMATIC_RE = re.compile(r"^\s*([-*_])(\s*\1){2,}\s*$")
UL_RE = re.compile(r"^(\s*)([-*+])\s+(.*)$")
OL_RE = re.compile(r"^(\s*)(\d+)([.)])\s+(.*)$")
BQ_RE = re.compile(r"^>\s?(.*)$")
FENCE_RE = re.compile(r"^(`{3,})\s*(\S*)\s*$")
ROW_RE = re.compile(r"^\|(.+)\|\s*$")
DELIM_RE = re.compile(r"^ {0,3}\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$")
HEADER_ROW_RE = re.compile(r"^ {0,3}\S")
HEADING_PREFIX_RE = re.compile(r"^#{1,6}\s+")
# ADR 0020: an HTML comment block, as CommonMark has it — it opens on a line
# starting with `<!--` (up to three spaces in), may interrupt a paragraph, and
# ends on the line holding `-->` (the end of the source when none does).
COMMENT_RE = re.compile(r"^ {0,3}<!--")


# ── Public API ────────────────────────────────────────────────────────────────

def scan(source: str, idx: SourceIndex | None = None) -> tuple[Block, ...]:
    """Scan *source* into an immutable sequence of Block nodes. *idx* is the
    source's span index, built here unless the caller already has one."""
    if idx is None:
        idx = index(source)
    blocks: list[Block] = []
    lines = split_lines(source)

    i = 0
    while i < len(lines):
        line = lines[i]
        if line.text.strip() == "":
            i += 1
            continue

        fence_result = try_fence(idx, lines, i)
        if fence_result is not None:
            blocks.append(fence_result[0])
            i = fence_result[1]
            continue

        comment_result = try_comment(idx, lines, i)
        if comment_result is not None:
            blocks.append(comment_result[0])
            i = comment_result[1]
            continue

        table_result = try_table(idx, lines, i)
        if table_result is not None:
            blocks.append(table_result[0])
            i = table_result[1]
            continue

        thematic = try_thematic(idx, line)
        if thematic is not None:
            blocks.append(thematic)
            i += 1
            continue

        bq_result = try_blockquote(idx, lines, i)
        if bq_result is not None:
            blocks.append(bq_result[0])
            i = bq_result[1]
            continue

        heading = try_heading(idx, line)
        if heading is not None:
            blocks.append(heading)
            i += 1
            continue

        list_item = try_list_item(idx, line)
        if list_item is not None:
            blocks.append(list_item)
            i += 1
            continue

        paragraph, next_i = consume_paragraph(idx, lines, i)
        blocks.append(_image_of(idx, paragraph) or paragraph)
        i = next_i

    return tuple(blocks)


# ── Internal helpers ──────────────────────────────────────────────────────────

def split_lines(source: str) -> tuple[RawLine, ...]:
    """Split *source* into RawLines with UTF-16 start/end offsets.

    ``str.split`` finds the newlines without visiting every character from
    Python. '\\n' is always 1 UTF-16 unit (U+000A is BMP), so each line starts
    utf16_len(previous line) + 1 after the previous one. A source with no
    newline (even an empty one) is one line — mirrors TS
    ``if (start <= source.length)``.
    """
    out: list[RawLine] = []
    start = 0
    for text in source.split("\n"):
        end = start + utf16_len(text)
        out.append(RawLine(text=text, start_offset=start, end_offset=end))
        start = end + 1
    return tuple(out)


def try_thematic(idx: SourceIndex, line: RawLine) -> Block | None:
    if not THEMATIC_RE.match(line.text):
        return None
    return ThematicBreak(
        span=span_at(idx, line.start_offset, line.end_offset)
    )


def try_heading(idx: SourceIndex, line: RawLine) -> Block | None:
    m = re.match(r"^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$", line.text)
    if not m:
        return None
    hashes = m.group(1)
    text = (m.group(2) or "").strip()
    level = len(hashes)
    return Heading(
        level=level,
        text=text,
        span=span_at(idx, line.start_offset, line.end_offset),
    )


def try_list_item(idx: SourceIndex, line: RawLine) -> Block | None:
    ul = UL_RE.match(line.text)
    if ul:
        text = ul.group(3) or ""
        marker_start = line.start_offset + utf16_len(ul.group(1) or "")
        marker_end = marker_start + utf16_len(ul.group(2) or "")
        # str.find returns code-point index; convert to UTF-16 delta before
        # adding to the UTF-16 line.start_offset (mirrors TS indexOf).
        cp_idx = line.text.find(text)
        text_start = line.start_offset + to_utf16_offset(line.text, cp_idx)
        return ListItem(
            text=text,
            span=span_at(idx, line.start_offset, line.end_offset),
            segment_map=(SegmentOffset(text_offset=0, source_offset=text_start),),
            ordered=False,
            marker_span=span_at(idx, marker_start, marker_end),
        )
    ol = OL_RE.match(line.text)
    if ol:
        text = ol.group(4) or ""
        marker_start = line.start_offset + utf16_len(ol.group(1) or "")
        marker_end = (
            marker_start
            + utf16_len(ol.group(2) or "")
            + utf16_len(ol.group(3) or "")
        )
        cp_idx = line.text.find(text)
        text_start = line.start_offset + to_utf16_offset(line.text, cp_idx)
        return ListItem(
            text=text,
            span=span_at(idx, line.start_offset, line.end_offset),
            segment_map=(SegmentOffset(text_offset=0, source_offset=text_start),),
            ordered=True,
            marker_span=span_at(idx, marker_start, marker_end),
        )
    return None


def try_blockquote(
    idx: SourceIndex,
    lines: tuple[RawLine, ...],
    start_idx: int,
) -> tuple[Block, int] | None:
    if start_idx >= len(lines):
        return None
    first = lines[start_idx]
    m = BQ_RE.match(first.text)
    if not m:
        return None

    # Each quoted line drops its `> ` prefix — block structure, not text — so
    # the joined text needs one segment entry per line to map back to source.
    first_segment = m.group(1) or ""
    cp_idx = first.text.find(first_segment)
    segments: list[str] = [first_segment]
    segment_map: list[SegmentOffset] = [
        SegmentOffset(
            text_offset=0,
            source_offset=first.start_offset + to_utf16_offset(first.text, cp_idx),
        )
    ]
    # joined_text_offset tracks UTF-16 units written to the joined text so far.
    joined_text_offset = utf16_len(first_segment)

    i = start_idx + 1
    end_offset = first.end_offset
    while i < len(lines):
        ln = lines[i]
        next_m = BQ_RE.match(ln.text)
        if not next_m:
            break
        segment = next_m.group(1) or ""
        cp_idx2 = ln.text.find(segment)
        joined_text_offset += 1  # newline separator (1 UTF-16 unit)
        segment_map.append(
            SegmentOffset(
                text_offset=joined_text_offset,
                source_offset=ln.start_offset + to_utf16_offset(ln.text, cp_idx2),
            )
        )
        segments.append(segment)
        joined_text_offset += utf16_len(segment)
        end_offset = ln.end_offset
        i += 1

    return (
        Blockquote(
            text="\n".join(segments),
            span=span_at(idx, first.start_offset, end_offset),
            segment_map=tuple(segment_map),
        ),
        i,
    )


def consume_paragraph(
    idx: SourceIndex,
    lines: tuple[RawLine, ...],
    start_idx: int,
) -> tuple[Block, int]:
    if start_idx >= len(lines):
        raise ValueError("invariant: start_idx out of range")
    first = lines[start_idx]

    end_idx = start_idx
    while end_idx + 1 < len(lines):
        candidate_idx = end_idx + 1
        candidate = lines[candidate_idx]
        if candidate.text.strip() == "":
            break
        if _starts_another_block(candidate.text):
            break
        if ROW_RE.match(candidate.text):
            break
        if _starts_table(lines, candidate_idx):
            break
        end_idx += 1

    if end_idx >= len(lines):
        raise ValueError("invariant: end_idx out of range")
    last = lines[end_idx]

    start_offset = first.start_offset
    end_offset = last.end_offset
    # Use slice_at to extract the raw text via UTF-16 offsets (mirrors
    # TS source.slice(startOffset, endOffset) which uses UTF-16 indices).
    return (
        Paragraph(
            text=slice_at(idx, start_offset, end_offset),
            span=span_at(idx, start_offset, end_offset),
            segment_map=(SegmentOffset(text_offset=0, source_offset=start_offset),),
        ),
        end_idx + 1,
    )


def _starts_another_block(text: str) -> bool:
    """True when *text* opens a block that ends a paragraph or a table without a
    blank line."""
    return any(
        pattern.match(text)
        for pattern in (
            HEADING_PREFIX_RE,
            UL_RE,
            OL_RE,
            BQ_RE,
            FENCE_RE,
            THEMATIC_RE,
            COMMENT_RE,
        )
    )


def try_comment(
    idx: SourceIndex,
    lines: tuple[RawLine, ...],
    start_idx: int,
) -> tuple[Block, int] | None:
    if start_idx >= len(lines):
        return None
    start = lines[start_idx]
    if not COMMENT_RE.match(start.text):
        return None
    # Code-point index in the opening line just past `<!--`; offsets below
    # are converted to UTF-16 before they touch the source.
    open_cp = start.text.find("<!--") + 4
    open_offset = start.start_offset + to_utf16_offset(start.text, open_cp)
    i = start_idx
    close = -1
    while i < len(lines):
        ln = lines[i]
        at = ln.text.find("-->", open_cp if i == start_idx else 0)
        if at >= 0:
            close = ln.start_offset + to_utf16_offset(ln.text, at)
            break
        i += 1
    last = lines[min(i, len(lines) - 1)]
    # Anything after `-->` on its line still belongs to the block; it makes the
    # content more than tags, so the text keeps it.
    if close >= 0:
        text = slice_at(idx, open_offset, close) + slice_at(idx, close + 3, last.end_offset)
    else:
        text = slice_at(idx, open_offset, last.end_offset)
    return (
        Comment(
            text=text,
            span=span_at(idx, start.start_offset, last.end_offset),
        ),
        i + 1,
    )


def try_fence(
    idx: SourceIndex,
    lines: tuple[RawLine, ...],
    start_idx: int,
) -> tuple[Block, int] | None:
    if start_idx >= len(lines):
        return None
    start = lines[start_idx]
    open_m = FENCE_RE.match(start.text)
    if not open_m:
        return None
    fence_marker = open_m.group(1) or ""
    info = (open_m.group(2) or "").strip()

    i = start_idx + 1
    body_start: int | None = None
    body_end: int | None = None
    end_offset = start.end_offset

    while i < len(lines):
        ln = lines[i]
        close_m = FENCE_RE.match(ln.text)
        if close_m and len(close_m.group(1) or "") >= len(fence_marker):
            end_offset = ln.end_offset
            break
        if body_start is None:
            body_start = ln.start_offset
        body_end = ln.end_offset + 1  # +1 to include the '\n' after this line
        i += 1

    if body_start is not None and body_end is not None:
        body = slice_at(idx, body_start, body_end)
    else:
        body = ""

    fallback = start.end_offset
    body_span = span_at(
        idx,
        body_start if body_start is not None else fallback,
        body_end if body_end is not None else fallback,
    )
    return (
        Fence(
            info=info,
            body=body,
            body_span=body_span,
            span=span_at(idx, start.start_offset, end_offset),
        ),
        i + 1,
    )


def _starts_table(lines: tuple[RawLine, ...], idx: int) -> bool:
    """True when the line at *idx* is a table header: a delimiter row follows it.

    GFM makes the outer pipes of both optional. Without them the delimiter row
    still needs a pipe and as many columns as the header, so that text above a
    ``---`` is not taken for a table.
    """
    if idx + 1 >= len(lines):
        return False
    header = lines[idx].text
    delimiter = lines[idx + 1].text
    if not DELIM_RE.match(delimiter) or "|" not in delimiter:
        return False
    if not HEADER_ROW_RE.match(header):
        return False
    if _starts_another_block(header) or _starts_another_block(delimiter):
        return False
    if ROW_RE.match(header) and ROW_RE.match(delimiter):
        return True
    return column_count(header) == column_count(delimiter)


# A table's body runs to a blank line or the start of another block, per GFM:
# any other line is a row, whatever pipes it has (#250).
def try_table(
    idx: SourceIndex,
    lines: tuple[RawLine, ...],
    start_idx: int,
) -> tuple[Block, int] | None:
    if not _starts_table(lines, start_idx):
        return None
    header_line = lines[start_idx]
    delim_line = lines[start_idx + 1]

    header_cells, header_cell_spans = parse_row_cells(
        header_line.text, header_line.start_offset, idx
    )
    header = Row(
        cells=header_cells,
        cell_spans=header_cell_spans,
        span=span_at(idx, header_line.start_offset, header_line.end_offset),
    )

    rows: list[Row] = []
    i = start_idx + 2
    while i < len(lines):
        ln = lines[i]
        if ln.text.strip() == "" or _starts_another_block(ln.text):
            break
        cells, cell_spans = parse_row_cells(ln.text, ln.start_offset, idx)
        rows.append(
            Row(
                cells=cells,
                cell_spans=cell_spans,
                span=span_at(idx, ln.start_offset, ln.end_offset),
            )
        )
        i += 1

    last_row = rows[-1] if rows else None
    end_offset = (
        last_row.span.end_offset if last_row is not None else delim_line.end_offset  # type: ignore[union-attr]
    )
    return (
        Table(
            span=span_at(idx, header_line.start_offset, end_offset),
            header=header,
            rows=tuple(rows),
        ),
        i,
    )


# ADR 0023: a paragraph that is nothing but one image. The destination has no
# whitespace or parentheses (or sits in ``<…>``); the optional title is in
# double or single quotes. A paragraph with anything else in it stays a
# paragraph.
_IMAGE_RE = re.compile(
    r"""^!\[([^\]]*)\]\(\s*(<[^<>]*>|[^\s()<>]+)(?:\s+(?:"([^"]*)"|'([^']*)'))?\s*\)$"""
)


def _image_of(idx: SourceIndex, paragraph: Block) -> Image | None:
    if not isinstance(paragraph, Paragraph):
        return None
    text = paragraph.text.strip()
    m = _IMAGE_RE.match(text)
    if m is None:
        return None
    alt = m.group(1)
    written = m.group(2)
    bracketed = written.startswith("<")
    target = written[1:-1] if bracketed else written
    # ``![`` + alt + ``](`` come before the destination, so a search from there
    # cannot land on the same text inside the alt. Offsets are UTF-16 units.
    before = paragraph.text[: paragraph.text.index(text)] + text[
        : text.index(written, len(alt) + 4)
    ]
    start = paragraph.span.start_offset + utf16_len(before) + (1 if bracketed else 0)  # type: ignore[union-attr]
    title = m.group(3) if m.group(3) is not None else m.group(4)
    return Image(
        span=paragraph.span,
        alt=alt,
        target=target,
        target_span=span_at(idx, start, start + utf16_len(target)),
        title=title,
    )
