//! Top-level parse entry point: `scan` then `structure` — port of `parse.ts` /
//! `Parse.java`.

use crate::ast::Doc;
use crate::span::SourceIndex;
use crate::{scanner, structurer};

/// Parses `source` into a [`Doc`]. The source is indexed once, and every span
/// the scanner and structurer take from it is a lookup in that index.
pub fn parse(path: &str, source: &str) -> Doc {
    let index = SourceIndex::new(source);
    structurer::structure_indexed(path, source, scanner::scan_indexed(source, &index), &index)
}
