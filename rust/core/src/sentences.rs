//! Splits a block of text into sentence-level spans so the matcher can try each
//! sentence independently — port of `sentences.ts` / `Sentences.java`. Operates
//! on `char`s with a running UTF-16 offset table (the Python-port approach): the
//! split decisions use BMP terminators, and emitted offsets are UTF-16.

//!
//! A soft line break (a plain newline inside a paragraph, which Markdown renders
//! as a space) is not a boundary: the line break and the spaces around it read
//! as one space in `text`, so a step expression can span a wrapped line. Only a
//! hard line break ends a sentence (see [`split_sentences`]). Because collapsing
//! a line break changes the text's length, `offsets` maps a position in `text`
//! back to the block text: use [`block_offset`].

use std::sync::LazyLock;

use regex::Regex;

use crate::offsets::{java_strip, java_strip_leading, utf16_index, utf16_len};

/// A sentence: the text the matcher sees plus its UTF-16 offsets into the input.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Sentence {
    pub text: String,
    /// Where the sentence starts and ends in the block text.
    pub start_offset: usize,
    pub end_offset: usize,
    /// Where each stretch of `text` starts in the block text, in order. The
    /// first entry is always `(0, start_offset)`; every soft line break adds one
    /// after the space it became.
    pub offsets: Vec<SentenceOffset>,
}

/// A position in a sentence's `text` and the block-text position it maps to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SentenceOffset {
    pub text_offset: usize,
    pub block_offset: usize,
}

impl Sentence {
    /// A sentence with no soft line break in it.
    pub fn new(text: impl Into<String>, start_offset: usize, end_offset: usize) -> Sentence {
        Sentence {
            text: text.into(),
            start_offset,
            end_offset,
            offsets: vec![SentenceOffset {
                text_offset: 0,
                block_offset: start_offset,
            }],
        }
    }
}

/// A soft line break and the spaces or tabs around it: one space in a sentence.
static SOFT_BREAK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[ \t]*\n[ \t]*").unwrap());

/// Where `text_offset` (a UTF-16 position in `sentence.text`) is in the block text.
pub fn block_offset(sentence: &Sentence, text_offset: usize) -> usize {
    let mut at = sentence.offsets.first().copied().unwrap_or(SentenceOffset {
        text_offset: 0,
        block_offset: sentence.start_offset,
    });
    for o in &sentence.offsets {
        if o.text_offset > text_offset {
            break;
        }
        at = *o;
    }
    at.block_offset + (text_offset - at.text_offset)
}

/// The text of a block-text range as a sentence reads it: soft line breaks, and
/// the spaces around them, as one space.
pub fn collapse_soft_breaks(text: &str) -> String {
    SOFT_BREAK.replace_all(text, " ").into_owned()
}

const ABBREVIATIONS: [&str; 5] = ["e.g.", "i.e.", "etc.", "cf.", "vs."];

/// Splits `text` on `.`/`!`/`?` terminators and on hard line breaks (a line
/// ending in a backslash or in two or more spaces, or followed by a blank line),
/// skipping backtick code-span and double-quoted interiors, and treating
/// decimals and a fixed abbreviation list as non-terminating dots. Any other
/// newline is a soft line break and stays inside the sentence.
pub fn split_sentences(text: &str) -> Vec<Sentence> {
    let chars: Vec<char> = text.chars().collect();
    let n = chars.len();

    // Prefix table: cp_to_u16[i] = UTF-16 offset of char i; cp_to_u16[n] = total.
    let mut cp_to_u16 = vec![0usize; n + 1];
    for i in 0..n {
        cp_to_u16[i + 1] = cp_to_u16[i] + chars[i].len_utf16();
    }

    // Mark backtick code spans and double-quoted strings as no-split zones.
    let mut skip = vec![false; n];
    let mut j = 0;
    while j < n {
        let c = chars[j];
        if c == '`' || c == '"' {
            match find_char(&chars, j + 1, c) {
                Some(close) => {
                    for entry in skip.iter_mut().take(close + 1).skip(j) {
                        *entry = true;
                    }
                    j = close;
                }
                None => break,
            }
        }
        j += 1;
    }

    let mut out = Vec::new();
    let mut segment_start = 0usize;
    let mut i = 0;
    while i < n {
        if skip[i] {
            i += 1;
            continue;
        }
        let ch = chars[i];
        let terminator = ch == '.' || ch == '!' || ch == '?';
        if (terminator && !(ch == '.' && is_inside_number_or_abbrev(&chars, i)))
            || is_hard_break(&chars, i)
        {
            // A terminator belongs to its sentence; a hard break's backslash is markup.
            let end = if terminator {
                i + 1
            } else if i > 0 && chars[i - 1] == '\\' {
                i - 1
            } else {
                i
            };
            push_segment(&mut out, &chars, &cp_to_u16, segment_start, end);
            if terminator {
                i += 1;
            }
            // Skip following whitespace so the next sentence starts at content.
            while i < n && matches!(chars[i], ' ' | '\t' | '\n') {
                i += 1;
            }
            segment_start = i;
            continue;
        }
        i += 1;
    }
    push_segment(&mut out, &chars, &cp_to_u16, segment_start, n);
    out
}

/// A newline that ends a sentence: after a backslash, after two or more spaces,
/// or before a blank line (or the end of the text).
fn is_hard_break(chars: &[char], i: usize) -> bool {
    if chars[i] != '\n' {
        return false;
    }
    if i >= 1 && chars[i - 1] == '\\' {
        return true;
    }
    if i >= 2 && chars[i - 1] == ' ' && chars[i - 2] == ' ' {
        return true;
    }
    let mut j = i + 1;
    while j < chars.len() && (chars[j] == ' ' || chars[j] == '\t') {
        j += 1;
    }
    j >= chars.len() || chars[j] == '\n'
}

fn find_char(chars: &[char], from: usize, target: char) -> Option<usize> {
    (from..chars.len()).find(|&k| chars[k] == target)
}

fn push_segment(
    out: &mut Vec<Sentence>,
    chars: &[char],
    cp_to_u16: &[usize],
    start: usize,
    end: usize,
) {
    if end <= start {
        return;
    }
    let raw: String = chars[start..end].iter().collect();
    let slice = java_strip(&raw);
    if slice.is_empty() {
        return;
    }
    let leading = utf16_len(&raw) - utf16_len(java_strip_leading(&raw));
    let start_offset = cp_to_u16[start] + leading;
    let mut offsets = vec![SentenceOffset {
        text_offset: 0,
        block_offset: start_offset,
    }];
    let mut text = String::new();
    let mut last = 0usize;
    for m in SOFT_BREAK.find_iter(slice) {
        text.push_str(&slice[last..m.start()]);
        text.push(' ');
        last = m.end();
        offsets.push(SentenceOffset {
            text_offset: utf16_len(&text),
            block_offset: start_offset + utf16_index(slice, last),
        });
    }
    text.push_str(&slice[last..]);
    out.push(Sentence {
        text,
        start_offset,
        end_offset: start_offset + utf16_len(slice),
        offsets,
    });
}

fn is_inside_number_or_abbrev(chars: &[char], dot_pos: usize) -> bool {
    let prev = if dot_pos > 0 {
        chars[dot_pos - 1]
    } else {
        '\0'
    };
    let next = if dot_pos + 1 < chars.len() {
        chars[dot_pos + 1]
    } else {
        '\0'
    };
    if prev.is_ascii_digit() && next.is_ascii_digit() {
        return true;
    }
    // Known abbreviations ending at dot_pos+1.
    for abbrev in ABBREVIATIONS {
        let len = abbrev.chars().count();
        let from = (dot_pos + 1).saturating_sub(len);
        let candidate: String = chars[from..dot_pos + 1].iter().collect();
        if candidate == abbrev {
            return true;
        }
    }
    // Lowercase letter following → likely intra-word.
    next.is_ascii_lowercase()
}
