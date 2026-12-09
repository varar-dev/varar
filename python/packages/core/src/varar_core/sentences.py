"""sentences.py — port of typescript/packages/core/src/sentences.ts.

Splits a block of plain text into sentences on . ! ? and hard line breaks,
skipping terminators inside backtick spans and double-quoted strings and
treating common abbreviations as non-breaking.

A soft line break (a plain newline inside a paragraph, which Markdown renders
as a space) is not a boundary: the line break and the spaces around it read as
one space in ``Sentence.text``, so a step expression can span a wrapped line.
Only a hard line break ends a sentence: a line ending in a backslash or in two
or more spaces (CommonMark's hard line break), or followed by a blank line.
Because collapsing a line break changes the text's length,
``Sentence.offsets`` maps a position in ``text`` back to the block text: use
:func:`block_offset`.

All start_offset / end_offset values are UTF-16 code-unit offsets into the
original *text* string, matching JavaScript's string-index convention (the
TypeScript source operates on JS UTF-16 strings directly).
"""
from __future__ import annotations

import re
from dataclasses import dataclass

from varar_core.span import utf16_len

_ABBREVIATIONS: frozenset[str] = frozenset(["e.g.", "i.e.", "etc.", "cf.", "vs."])
_TERMINATOR = re.compile(r"[\n.!?]")
_QUOTE = re.compile(r'[`"]')
# A soft line break and the spaces or tabs around it: one space in a sentence.
_SOFT_BREAK = re.compile(r"[ \t]*\n[ \t]*")


@dataclass(frozen=True, slots=True)
class SentenceOffset:
    """Where a stretch of a sentence's text starts in the block text (both
    UTF-16 offsets)."""

    text_offset: int
    block_offset: int


@dataclass(frozen=True, slots=True)
class Sentence:
    text: str
    start_offset: int  # UTF-16 offset into the source block text
    end_offset: int    # UTF-16 offset into the source block text
    # Where each stretch of ``text`` starts in the block text, in order. The
    # first entry is always (0, start_offset); every soft line break adds one
    # after the space it became.
    offsets: tuple[SentenceOffset, ...]


def block_offset(sentence: Sentence, text_offset: int) -> int:
    """Where *text_offset* (a UTF-16 position in ``sentence.text``) is in the
    block text."""
    at = (
        sentence.offsets[0]
        if sentence.offsets
        else SentenceOffset(text_offset=0, block_offset=sentence.start_offset)
    )
    for o in sentence.offsets:
        if o.text_offset > text_offset:
            break
        at = o
    return at.block_offset + (text_offset - at.text_offset)


def collapse_soft_breaks(text: str) -> str:
    """The text of a block-text range as a sentence reads it: soft line
    breaks, and the spaces around them, as one space."""
    return _SOFT_BREAK.sub(" ", text)


def _is_hard_break(text: str, i: int) -> bool:
    """A newline that ends a sentence: after a backslash, after two or more
    spaces, or before a blank line (or the end of the text)."""
    if text[i] != "\n":
        return False
    if i >= 1 and text[i - 1] == "\\":
        return True
    if i >= 2 and text[i - 1] == " " and text[i - 2] == " ":
        return True
    n = len(text)
    j = i + 1
    while j < n and text[j] in (" ", "\t"):
        j += 1
    return j >= n or text[j] == "\n"


def _build_cp_to_u16(text: str) -> list[int]:
    """Return a list where cp_to_u16[cp_i] is the UTF-16 offset of text[cp_i]."""
    result: list[int] = [0] * (len(text) + 1)
    u16 = 0
    for i, ch in enumerate(text):
        result[i] = u16
        u16 += 2 if ord(ch) > 0xFFFF else 1
    result[len(text)] = u16
    return result


def _is_inside_number_or_abbrev(text: str, dot_pos: int) -> bool:
    """Mirror isInsideNumberOrAbbrev from sentences.ts."""
    prev = text[dot_pos - 1] if dot_pos > 0 else ""
    nxt = text[dot_pos + 1] if dot_pos + 1 < len(text) else ""
    # Digit . Digit → decimal number
    if prev.isdigit() and nxt.isdigit():
        return True
    # Known abbreviations ending at dot_pos+1
    for abbrev in _ABBREVIATIONS:
        start = max(0, dot_pos + 1 - len(abbrev))
        if text[start : dot_pos + 1] == abbrev:
            return True
    # Lowercase letter following → likely intra-word
    if nxt.islower():
        return True
    return False


def _push_segment(
    out: list[Sentence],
    text: str,
    start_cp: int,
    end_cp: int,
    cp_to_u16: list[int] | None,
) -> None:
    """Mirror pushSegment from sentences.ts.

    Trims whitespace; if anything remains, appends a Sentence with UTF-16
    start/end offsets that correspond to the trimmed content.
    """
    if end_cp <= start_cp:
        return
    raw = text[start_cp:end_cp]
    stripped = raw.strip()
    if not stripped:
        return
    # Leading and trailing whitespace are all ASCII (1 u16 unit each).
    lead = len(raw) - len(raw.lstrip())
    trail = len(raw) - len(raw.rstrip())
    trimmed_start_cp = start_cp + lead
    trimmed_end_cp = end_cp - trail
    start_u16 = trimmed_start_cp if cp_to_u16 is None else cp_to_u16[trimmed_start_cp]
    end_u16 = trimmed_end_cp if cp_to_u16 is None else cp_to_u16[trimmed_end_cp]
    offsets = [SentenceOffset(text_offset=0, block_offset=start_u16)]
    pieces: list[str] = []
    text_u16 = 0
    last = 0
    for m in _SOFT_BREAK.finditer(stripped):
        piece = stripped[last : m.start()]
        pieces.append(piece)
        pieces.append(" ")
        text_u16 += utf16_len(piece) + 1
        last = m.end()
        end_cp = trimmed_start_cp + last
        offsets.append(
            SentenceOffset(
                text_offset=text_u16,
                block_offset=end_cp if cp_to_u16 is None else cp_to_u16[end_cp],
            )
        )
    pieces.append(stripped[last:])
    out.append(
        Sentence(
            text="".join(pieces),
            start_offset=start_u16,
            end_offset=end_u16,
            offsets=tuple(offsets),
        )
    )


def split_sentences(text: str) -> tuple[Sentence, ...]:
    """Split *text* into sentences, returning UTF-16 offsets.

    Faithful port of splitSentences in sentences.ts:
    * Backtick spans and double-quoted strings are no-split zones.
    * Splits on . ! ? and hard line breaks (unless inside a no-split zone or
      an abbreviation); a soft line break stays inside the sentence.
    * Whitespace after a boundary is consumed before the next segment starts.

    Jumps from one terminator to the next with a regexp search rather than
    visiting every character: the rules are the same, but planning a large
    project splits tens of thousands of blocks.
    """
    # A string without astral characters has a code point per UTF-16 unit.
    cp_to_u16 = None if utf16_len(text) == len(text) else _build_cp_to_u16(text)
    n = len(text)
    out: list[Sentence] = []
    zones = _no_split_zones(text)
    zone = 0
    segment_start = 0

    for m in _TERMINATOR.finditer(text):
        i = m.start()
        if i < segment_start:
            # Inside the whitespace a previous terminator consumed.
            continue
        while zone < len(zones) and zones[zone][1] < i:
            zone += 1
        if zone < len(zones) and zones[zone][0] <= i:
            continue
        if text[i] == "\n":
            if not _is_hard_break(text, i):
                continue
            # A hard break's backslash is markup, not sentence text.
            end = i - 1 if i >= 1 and text[i - 1] == "\\" else i
        elif text[i] == "." and _is_inside_number_or_abbrev(text, i):
            continue
        else:
            # A terminator belongs to its sentence.
            end = i + 1
            i = end
        _push_segment(out, text, segment_start, end, cp_to_u16)
        # Skip following whitespace (spaces, tabs, newlines).
        while i < n and text[i] in (" ", "\t", "\n"):
            i += 1
        segment_start = i

    _push_segment(out, text, segment_start, n, cp_to_u16)
    return tuple(out)


def _no_split_zones(text: str) -> list[tuple[int, int]]:
    """Backtick spans and double-quoted strings, as ascending inclusive
    (start, end) code-point ranges: terminators inside them don't split. An
    opening mark with no closing one ends the search — nothing after it is
    protected."""
    zones: list[tuple[int, int]] = []
    j = 0
    while (m := _QUOTE.search(text, j)) is not None:
        j = m.start()
        close = text.find(text[j], j + 1)
        if close == -1:
            break
        zones.append((j, close))
        j = close + 1
    return zones
