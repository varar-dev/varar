"""Spans and UTF-16 offset conversion.

Python strings are code-point indexed, but every offset in a Span counts
UTF-16 code units (the TypeScript reference's string indexing), so the whole
core converts to and from UTF-16 here.

Anything taking more than a handful of positions from the same source builds
an index once with :func:`index` and uses the ``*_at`` functions; the others
build a throwaway index per call and suit a short string or a one-off lookup.
"""

import re
from bisect import bisect_left
from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class Span:
    start_offset: int
    end_offset: int
    start_line: int
    start_col: int
    end_line: int
    end_col: int


@dataclass(frozen=True, slots=True)
class SourceIndex:
    """Where a source's lines start and where its astral characters sit, found
    in one pass so that every later position lookup is a binary search.
    Walking the source from its first character for each span made parsing
    quadratic in the length of the oath (varar-dev/varar#130).

    ``line_starts``: the UTF-16 offset each line starts at; entry 0 is 0.
    ``astral_cps``: the code-point index of each astral character, ascending.
    ``astral_u16s``: the UTF-16 offset of each of those same characters.
    """

    source: str
    line_starts: tuple[int, ...]
    astral_cps: tuple[int, ...]
    astral_u16s: tuple[int, ...]


_ASTRAL = re.compile("[\U00010000-\U0010ffff]")
_NEWLINE = re.compile("\n")


def utf16_len(s: str) -> int:
    """UTF-16 code-unit length of *s* (astral characters count as 2)."""
    if s.isascii():
        return len(s)
    return len(s.encode("utf-16-le", "surrogatepass")) // 2


def _astral_cps(source: str) -> tuple[int, ...]:
    if source.isascii():
        return ()
    return tuple(m.start() for m in _ASTRAL.finditer(source))


def index(source: str) -> SourceIndex:
    """Index *source* for the ``*_at`` lookups."""
    astral_cps = _astral_cps(source)
    # The i-th astral character sits i UTF-16 units further on than its
    # code-point index, one for each astral character before it.
    astral_u16s = tuple(cp + i for i, cp in enumerate(astral_cps))
    if astral_cps:
        line_starts = (0,) + tuple(
            m.start() + 1 + bisect_left(astral_cps, m.start()) for m in _NEWLINE.finditer(source)
        )
    else:
        line_starts = (0,) + tuple(m.start() + 1 for m in _NEWLINE.finditer(source))
    return SourceIndex(
        source=source, line_starts=line_starts, astral_cps=astral_cps, astral_u16s=astral_u16s
    )


def utf16_offset_at(idx: SourceIndex, cp_index: int) -> int:
    """UTF-16 offset of the code-point index *cp_index* (clamped to the source)."""
    cp = min(max(cp_index, 0), len(idx.source))
    return cp + bisect_left(idx.astral_cps, cp)


def cp_index_at(idx: SourceIndex, u16: int) -> int:
    """The code-point index at a UTF-16 offset. An offset between the two
    halves of a surrogate pair rounds up past the character; one beyond the
    end is the end."""
    if u16 <= 0:
        return 0
    before = bisect_left(idx.astral_u16s, u16)
    cp = u16 - before
    if before > 0 and idx.astral_u16s[before - 1] + 1 == u16:
        cp += 1
    return min(cp, len(idx.source))


def slice_at(idx: SourceIndex, start_u16: int, end_u16: int) -> str:
    """Slice the indexed source by UTF-16 offsets."""
    return idx.source[cp_index_at(idx, start_u16) : cp_index_at(idx, end_u16)]


def line_col_at(idx: SourceIndex, offset_u16: int) -> tuple[int, int]:
    """1-based (line, col) at a UTF-16 offset; col counts UTF-16 units and
    resets to 1 after each newline. Rounds to a character boundary first, as
    :func:`cp_index_at` does."""
    u16 = utf16_offset_at(idx, cp_index_at(idx, offset_u16))
    line =bisect_left(idx.line_starts, u16 + 1)
    return line, u16 - idx.line_starts[line - 1] + 1


def span_at(idx: SourceIndex, start_u16: int, end_u16: int) -> Span:
    """Build a Span from UTF-16 start/end offsets into the indexed source."""
    sl, sc = line_col_at(idx, start_u16)
    el, ec = line_col_at(idx, end_u16)
    return Span(start_u16, end_u16, sl, sc, el, ec)


def to_utf16_offset(source: str, cp_index: int) -> int:
    """UTF-16 offset of the code-point index *cp_index* in *source*."""
    return utf16_len(source[:cp_index])


def cp_index_for_utf16(source: str, u16: int) -> int:
    """Inverse of :func:`to_utf16_offset`: the code-point index at a UTF-16
    offset. An ASCII string's code points are its UTF-16 units, so it needs
    no index; otherwise only the astral positions are needed."""
    if source.isascii():
        return min(max(u16, 0), len(source))
    astral_cps = _astral_cps(source)
    return cp_index_at(
        SourceIndex(
            source=source,
            line_starts=(0,),
            astral_cps=astral_cps,
            astral_u16s=tuple(cp + i for i, cp in enumerate(astral_cps)),
        ),
        u16,
    )


def utf16_slice(source: str, start_u16: int, end_u16: int) -> str:
    """Slice *source* by UTF-16 offsets, returning the covered substring."""
    return source[cp_index_for_utf16(source, start_u16) : cp_index_for_utf16(source, end_u16)]


def line_col(source: str, offset_u16: int) -> tuple[int, int]:
    """1-based (line, col) at a UTF-16 offset."""
    return line_col_at(index(source), offset_u16)


def span_from_offsets(source: str, start_u16: int, end_u16: int) -> Span:
    """Build a Span from UTF-16 start/end offsets."""
    return span_at(index(source), start_u16, end_u16)
