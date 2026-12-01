//! Source positions/ranges anchored to UTF-16 code-unit offsets (1-based
//! line/column). Port of `varar-core/src/span.ts` / `Span.java`.

/// A source range `[start_offset, end_offset)` in UTF-16 code units, with
/// 1-based line/column at each end.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Span {
    pub start_offset: usize,
    pub end_offset: usize,
    pub start_line: usize,
    pub start_col: usize,
    pub end_line: usize,
    pub end_col: usize,
}

/// A 1-based line/column position.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LineCol {
    pub line: usize,
    pub col: usize,
}

impl Span {
    /// Computes a [`Span`] for `[start_offset, end_offset)` (UTF-16 offsets) into
    /// `source`. One span from a source nobody has indexed: anything taking more
    /// than a handful of spans from the same source builds a [`SourceIndex`]
    /// once and calls [`SourceIndex::span`].
    pub fn from_offsets(source: &str, start_offset: usize, end_offset: usize) -> Span {
        SourceIndex::new(source).span(start_offset, end_offset)
    }
}

/// Computes the 1-based (line, col) at `offset` (a UTF-16 code-unit index) into
/// `source`, counting UTF-16 code units like Java's `charAt` loop (so an astral
/// character advances `col` by 2). An offset past the end is the end.
pub fn line_col(source: &str, offset: usize) -> LineCol {
    SourceIndex::new(source).line_col(offset)
}

/// What every position lookup into one source needs, computed once per source
/// so each lookup costs a binary search instead of a walk from the first
/// character — a walk per span made parsing quadratic in the length of the oath
/// (varar-dev/varar#130).
///
/// Offsets in spans are UTF-16 code units while a Rust `str` is indexed by UTF-8
/// byte, so besides where each line starts the index records every character
/// whose two encodings differ in length; between two of those, a UTF-16 offset
/// and a byte index differ by a constant.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SourceIndex {
    /// The UTF-16 offset at which each line starts, ascending; entry 0 is 0.
    line_starts: Vec<usize>,
    /// Every non-ASCII character, in order.
    wide: Vec<WideChar>,
    utf16_len: usize,
    byte_len: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct WideChar {
    u16: usize,
    byte: usize,
    u16_len: usize,
    byte_len: usize,
}

impl WideChar {
    /// `byte - u16` just past this character — what to add to a UTF-16 offset
    /// after it (and before the next wide character) to get its byte index.
    fn skew_after(&self) -> usize {
        self.byte + self.byte_len - (self.u16 + self.u16_len)
    }
}

impl SourceIndex {
    /// Indexes `source` in one pass.
    pub fn new(source: &str) -> SourceIndex {
        let mut line_starts = vec![0];
        let mut wide = Vec::new();
        let mut u16 = 0;
        for (byte, c) in source.char_indices() {
            let u16_len = c.len_utf16();
            if c == '\n' {
                line_starts.push(u16 + 1);
            } else if !c.is_ascii() {
                wide.push(WideChar {
                    u16,
                    byte,
                    u16_len,
                    byte_len: c.len_utf8(),
                });
            }
            u16 += u16_len;
        }
        SourceIndex {
            line_starts,
            wide,
            utf16_len: u16,
            byte_len: source.len(),
        }
    }

    /// The source's length in UTF-16 code units.
    pub fn utf16_len(&self) -> usize {
        self.utf16_len
    }

    /// The [`Span`] of `[start_offset, end_offset)` (UTF-16 offsets).
    pub fn span(&self, start_offset: usize, end_offset: usize) -> Span {
        let start = self.line_col(start_offset);
        let end = self.line_col(end_offset);
        Span {
            start_offset,
            end_offset,
            start_line: start.line,
            start_col: start.col,
            end_line: end.line,
            end_col: end.col,
        }
    }

    /// 1-based line and column of `offset`: the last line starting at or before
    /// it. A newline belongs to the line it ends, so the offset just past it is
    /// column 1 of the next line. An offset past the end is the end.
    pub fn line_col(&self, offset: usize) -> LineCol {
        let offset = offset.min(self.utf16_len);
        let line = self.line_starts.partition_point(|&start| start <= offset) - 1;
        LineCol {
            line: line + 1,
            col: offset - self.line_starts[line] + 1,
        }
    }

    /// The byte index of UTF-16 offset `u16` — [`crate::offsets::byte_index`]
    /// without the walk. An offset inside a surrogate pair rounds up to the end
    /// of its character; one past the end is the end.
    pub fn byte_at(&self, u16: usize) -> usize {
        if u16 >= self.utf16_len {
            return self.byte_len;
        }
        let before = self.wide.partition_point(|w| w.u16 < u16);
        match before.checked_sub(1).map(|i| &self.wide[i]) {
            Some(w) if u16 < w.u16 + w.u16_len => w.byte + w.byte_len,
            Some(w) => u16 + w.skew_after(),
            None => u16,
        }
    }

    /// The UTF-16 offset of byte index `byte` — [`crate::offsets::utf16_index`]
    /// without the walk. A byte inside a character counts as its end; one past
    /// the end is the end.
    pub fn utf16_at(&self, byte: usize) -> usize {
        if byte >= self.byte_len {
            return self.utf16_len;
        }
        let before = self.wide.partition_point(|w| w.byte < byte);
        match before.checked_sub(1).map(|i| &self.wide[i]) {
            Some(w) if byte < w.byte + w.byte_len => w.u16 + w.u16_len,
            Some(w) => byte - w.skew_after(),
            None => byte,
        }
    }

    /// `source[start_u16..end_u16]` in UTF-16 offsets —
    /// [`crate::offsets::utf16_slice`] without the walk. `source` must be the
    /// string this index was built from.
    pub fn slice<'a>(&self, source: &'a str, start_u16: usize, end_u16: usize) -> &'a str {
        &source[self.byte_at(start_u16)..self.byte_at(end_u16)]
    }
}
