# test_span.py
import pytest

from varar_core.span import (
    cp_index_at,
    cp_index_for_utf16,
    index,
    line_col,
    line_col_at,
    slice_at,
    span_at,
    span_from_offsets,
    to_utf16_offset,
    utf16_len,
    utf16_offset_at,
    utf16_slice,
)

def test_utf16_len_ascii_and_astral():
    assert utf16_len("abc") == 3
    assert utf16_len("é") == 1          # BMP: 1 code unit
    assert utf16_len("😀") == 2          # astral: surrogate pair
    assert utf16_len("a😀b") == 4

def test_to_utf16_offset_counts_units_before_cp_index():
    s = "a😀b"                           # cp indices: a=0 😀=1 b=2
    assert to_utf16_offset(s, 0) == 0
    assert to_utf16_offset(s, 1) == 1    # after "a"
    assert to_utf16_offset(s, 2) == 3    # after "a😀" (1+2)

def test_utf16_slice_roundtrips_through_units():
    s = "x😀y"                           # u16: x=0 😀=1..3 y=3
    assert utf16_slice(s, 0, 1) == "x"
    assert utf16_slice(s, 1, 3) == "😀"
    assert utf16_slice(s, 3, 4) == "y"

def test_line_col_counts_utf16_units():
    s = "ab\n😀x"                        # u16 offsets: a0 b1 \n2 😀3-4 x5
    assert line_col(s, 1) == (1, 2)
    assert line_col(s, 5) == (2, 3)      # col counts the astral char as 2

def test_span_from_offsets():
    sp = span_from_offsets("hello", 0, 5)
    assert (sp.start_offset, sp.end_offset, sp.start_line, sp.start_col, sp.end_line, sp.end_col) == (0, 5, 1, 1, 1, 6)


# The definitions the source index must agree with: walk from the first
# character. Every lookup cost a walk like this until parsing a long oath took
# minutes (varar-dev/varar#130); the index answers the same questions by
# binary search.


def _walk_cp_index_for_utf16(source, u16):
    count = 0
    for i, ch in enumerate(source):
        if count >= u16:
            return i
        count += 2 if ord(ch) > 0xFFFF else 1
    return len(source)


def _walk_line_col(source, offset_u16):
    line, col, count = 1, 1, 0
    for ch in source:
        if count >= offset_u16:
            break
        width = 2 if ord(ch) > 0xFFFF else 1
        if ch == "\n":
            line, col = line + 1, 1
        else:
            col += width
        count += width
    return line, col


def _walk_utf16_offset(source, cp_index):
    return sum(2 if ord(ch) > 0xFFFF else 1 for ch in source[:cp_index])


_SOURCES = {
    "empty": "",
    "no newline": "one line",
    "trailing newline": "a\nb\n",
    "leading and consecutive newlines": "\n\nab\n\n\ncd",
    "CRLF line endings": "a\r\nbc\r\n",
    "astral characters": "a😀b\n😀😀\nc",
    "astral at both ends": "😀\n😀",
    "combining marks and BMP letters": "café ü\nñ",
}


@pytest.mark.parametrize("source", _SOURCES.values(), ids=_SOURCES.keys())
def test_index_answers_like_a_walk_from_the_start_at_every_offset(source):
    idx = index(source)
    u16_length = _walk_utf16_offset(source, len(source))
    assert utf16_len(source) == u16_length
    # Past both ends too, and between the halves of a surrogate pair: a span
    # may end there, and a caller may ask.
    for u16 in range(-1, u16_length + 3):
        cp = _walk_cp_index_for_utf16(source, u16)
        line_col_walked = _walk_line_col(source, u16)
        assert cp_index_at(idx, u16) == cp, f"u16 {u16}"
        assert cp_index_for_utf16(source, u16) == cp, f"u16 {u16}"
        assert line_col_at(idx, u16) == line_col_walked, f"u16 {u16}"
        assert line_col(source, u16) == line_col_walked, f"u16 {u16}"
        assert slice_at(idx, 0, u16) == source[:cp], f"u16 {u16}"
        assert utf16_slice(source, u16, u16_length + 1) == source[cp:], f"u16 {u16}"
        span = span_at(idx, 0, u16)
        assert (span.end_line, span.end_col) == line_col_walked, f"u16 {u16}"
    for cp in range(len(source) + 2):
        assert utf16_offset_at(idx, cp) == _walk_utf16_offset(source, cp), f"cp {cp}"
        assert to_utf16_offset(source, cp) == _walk_utf16_offset(source, cp), f"cp {cp}"
