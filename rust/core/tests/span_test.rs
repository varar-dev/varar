//! Port of `SpanTest.java` / `span.test.ts`.

use varar_core::offsets::{byte_index, utf16_index, utf16_len, utf16_slice};
use varar_core::span::{LineCol, SourceIndex, Span, line_col};

#[test]
fn span_from_offsets_computes_line_and_column_for_a_single_line_source() {
    let source = "hello world";
    let span = Span::from_offsets(source, 6, 11);
    assert_eq!(
        span,
        Span {
            start_offset: 6,
            end_offset: 11,
            start_line: 1,
            start_col: 7,
            end_line: 1,
            end_col: 12
        }
    );
}

#[test]
fn span_from_offsets_handles_multi_line_sources() {
    let source = "line one\nline two\nline three";
    // 'two' starts at offset 14, ends at 17
    let span = Span::from_offsets(source, 14, 17);
    assert_eq!(
        span,
        Span {
            start_offset: 14,
            end_offset: 17,
            start_line: 2,
            start_col: 6,
            end_line: 2,
            end_col: 9
        }
    );
}

#[test]
fn span_from_offsets_handles_a_range_crossing_a_newline() {
    let source = "ab\ncd";
    // From offset 1 ('b') to 4 ('d')
    let span = Span::from_offsets(source, 1, 4);
    assert_eq!(
        span,
        Span {
            start_offset: 1,
            end_offset: 4,
            start_line: 1,
            start_col: 2,
            end_line: 2,
            end_col: 2
        }
    );
}

#[test]
fn span_from_offsets_handles_astral_chars_natively() {
    let s = "a😀b"; // 😀 is a surrogate pair: 2 UTF-16 code units
    assert_eq!(4, utf16_len(s)); // UTF-16 code units, same as JS .length
    let sp = Span::from_offsets(s, 0, 4);
    assert_eq!(0, sp.start_offset);
    assert_eq!(4, sp.end_offset);
    assert_eq!(1, sp.start_line);
    assert_eq!(1, sp.start_col);
    assert_eq!(1, sp.end_line);
    assert_eq!(5, sp.end_col);
}

// The definition the source index must agree with: walk from the first
// character. Every span cost a walk like this until parsing a long oath took
// time quadratic in its length (varar-dev/varar#130); the index answers the
// same questions by binary search.
fn walked_line_col(text: &str, offset: usize) -> LineCol {
    let mut line = 1;
    let mut col = 1;
    for (idx, unit) in text.encode_utf16().enumerate() {
        if idx >= offset {
            break;
        }
        if unit == 0x000A {
            line += 1;
            col = 1;
        } else {
            col += 1;
        }
    }
    LineCol { line, col }
}

const SOURCES: [(&str, &str); 8] = [
    ("empty", ""),
    ("no newline", "one line"),
    ("trailing newline", "a\nb\n"),
    ("leading and consecutive newlines", "\n\nab\n\n\ncd"),
    ("CRLF line endings", "a\r\nbc\r\n"),
    ("astral characters", "a😀b\n😀😀\nc"),
    ("astral at both ends", "😀\n😀"),
    ("combining marks and BMP letters", "café ü\nñ€"),
];

#[test]
fn the_source_index_answers_like_a_walk_from_the_start_at_every_offset() {
    for (name, text) in SOURCES {
        let index = SourceIndex::new(text);
        let length = utf16_len(text);
        assert_eq!(length, index.utf16_len(), "{name}");
        // Past the end too, and inside every surrogate pair: a span may end
        // there, and a caller may ask.
        for u16 in 0..=length + 2 {
            assert_eq!(walked_line_col(text, u16), index.line_col(u16), "{name}: u16 {u16}");
            assert_eq!(walked_line_col(text, u16), line_col(text, u16), "{name}: u16 {u16}");
            assert_eq!(byte_index(text, u16), index.byte_at(u16), "{name}: u16 {u16}");
            assert_eq!(utf16_slice(text, 0, u16), index.slice(text, 0, u16), "{name}: u16 {u16}");
            for end in u16..=length + 2 {
                let (start_at, end_at) = (walked_line_col(text, u16), walked_line_col(text, end));
                let walked = Span {
                    start_offset: u16,
                    end_offset: end,
                    start_line: start_at.line,
                    start_col: start_at.col,
                    end_line: end_at.line,
                    end_col: end_at.col,
                };
                assert_eq!(walked, index.span(u16, end), "{name}: {u16}..{end}");
                assert_eq!(walked, Span::from_offsets(text, u16, end), "{name}: {u16}..{end}");
            }
        }
        for byte in (0..=text.len()).filter(|&b| text.is_char_boundary(b)) {
            assert_eq!(utf16_index(text, byte), index.utf16_at(byte), "{name}: byte {byte}");
        }
        assert_eq!(length, index.utf16_at(text.len() + 1), "{name}: past the end");
    }
}
