//! AST node types produced by the scanner/structurer — port of `ast.ts` /
//! `Ast.java`. Pure data; the sealed `Block`/`TableOrFence` interfaces become
//! Rust enums (exhaustive `match` replaces `instanceof`). Immutability is by
//! construction (owned fields, no mutation) — Java's `List.copyOf` defensive
//! copies have no Rust analog.

use crate::span::Span;

/// Maps a block-text offset to its source offset (both UTF-16).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SegmentOffset {
    pub text_offset: usize,
    pub source_offset: usize,
}

impl SegmentOffset {
    pub fn new(text_offset: usize, source_offset: usize) -> SegmentOffset {
        SegmentOffset {
            text_offset,
            source_offset,
        }
    }
}

/// A markdown heading (`#`..`######`); `level` is 1–6.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Heading {
    pub level: usize,
    pub text: String,
    pub span: Span,
}

/// A markdown paragraph.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Paragraph {
    pub text: String,
    pub span: Span,
    pub segment_map: Vec<SegmentOffset>,
}

/// A single list item (`-`/`*` or numbered).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ListItem {
    pub text: String,
    pub span: Span,
    pub segment_map: Vec<SegmentOffset>,
    pub ordered: bool,
    pub marker_span: Span,
}

/// A markdown blockquote (`>`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Blockquote {
    pub text: String,
    pub span: Span,
    pub segment_map: Vec<SegmentOffset>,
}

/// One row of a table: `cells` and `cell_spans` are parallel, same-length.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Row {
    pub cells: Vec<String>,
    pub cell_spans: Vec<Span>,
    pub span: Span,
}

/// A markdown table: a header [`Row`] plus zero or more data rows.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Table {
    pub span: Span,
    pub header: Row,
    pub rows: Vec<Row>,
}

/// A fenced code block; `info` is the text after the opening fence.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Fence {
    pub span: Span,
    pub info: String,
    pub body: String,
    pub body_span: Span,
}

/// A paragraph that is nothing but one image (ADR 0023): the slot of the step
/// before it. `target` is the destination as written, without `<…>`;
/// `target_span` is where it sits in the source.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Image {
    pub span: Span,
    pub alt: String,
    pub target: String,
    pub target_span: Span,
    pub title: Option<String>,
}

/// A thematic break (`---`/`***`/`___`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ThematicBreak {
    pub span: Span,
}

/// An HTML comment block (ADR 0020): a line that starts with `<!--` (after up
/// to three spaces) opens it, and the line holding `-->` ends it, as in
/// CommonMark. It is not prose, not a delimiter, and never part of a
/// neighbouring paragraph. `text` is what sits between `<!--` and `-->` (plus
/// anything after `-->` on its line).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Comment {
    pub text: String,
    pub span: Span,
}

/// A markdown block node — the closed union the structurer matches over.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Block {
    Heading(Heading),
    Paragraph(Paragraph),
    ListItem(ListItem),
    Blockquote(Blockquote),
    Table(Table),
    Fence(Fence),
    Image(Image),
    ThematicBreak(ThematicBreak),
    Comment(Comment),
}

/// What a tag comment (ADR 0020) tags, decided by the block after it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TagTarget {
    /// It sits above the oath's first heading: every example carries it.
    Oath,
    /// The heading after it, with its subsections.
    Section,
    /// The candidate after it — its index in [`Doc::examples`].
    Example(usize),
    /// Anything else followed it, or nothing did.
    Nothing,
}

impl TagTarget {
    /// The target's wire name.
    pub fn as_str(self) -> &'static str {
        match self {
            TagTarget::Oath => "oath",
            TagTarget::Section => "section",
            TagTarget::Example(_) => "example",
            TagTarget::Nothing => "nothing",
        }
    }
}

/// A comment whose whole content is `@name` tokens (ADR 0020), and what the
/// block after it made it tag. `tags` keeps the comment's own order and
/// repeats.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TagComment {
    pub tags: Vec<String>,
    pub span: Span,
    pub target: TagTarget,
}

impl Block {
    /// The block's source span (exhaustive over the union).
    pub fn span(&self) -> Span {
        match self {
            Block::Heading(h) => h.span,
            Block::Paragraph(p) => p.span,
            Block::ListItem(l) => l.span,
            Block::Blockquote(b) => b.span,
            Block::Table(t) => t.span,
            Block::Fence(f) => f.span,
            Block::Image(i) => i.span,
            Block::ThematicBreak(t) => t.span,
            Block::Comment(c) => c.span,
        }
    }
}

/// The block kinds that may appear as a [`Doc`] orphan attachment: a table, a
/// fence, or an image block (ADR 0023) that no step claimed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TableOrFence {
    Table(Table),
    Fence(Fence),
    Image(Image),
}

/// One matched example: the heading scope above it (outer→inner) plus its body
/// blocks (first is the candidate primary block, then any trailing attachments).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Example {
    pub scope_stack: Vec<String>,
    pub span: Span,
    pub body: Vec<Block>,
    /// True when a heading or thematic break (`---`) sits between this candidate
    /// and the previous one — i.e. a syntactic delimiter separates them (also
    /// true for the first candidate). The planner uses it to decide grouping: a
    /// candidate with this true always starts a new example; one with it false
    /// joins the open example only when the candidate before leaves it open
    /// (a list item, a trailing table or doc string, a reference block). See
    /// ADR 0012 and ADR 0022.
    pub preceded_by_delimiter: bool,
    /// The tags this candidate carries (ADR 0020): its own tag comment's, its
    /// enclosing sections', and the oath's — sorted, de-duplicated.
    pub tags: Vec<String>,
}

/// A parsed source file: its matched examples plus unattached table/fence blocks.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Doc {
    pub path: String,
    pub source: String,
    pub examples: Vec<Example>,
    pub orphan_attachments: Vec<TableOrFence>,
    /// Every heading in the document, in source order — the same nodes the
    /// scanner produced. The planner reads them to tell whether a reference
    /// anchor names exactly one section (ADR 0016).
    pub headings: Vec<Heading>,
    /// Every tag comment, in order, with what it tags (ADR 0020).
    pub tag_comments: Vec<TagComment>,
}
