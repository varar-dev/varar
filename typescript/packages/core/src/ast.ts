import type { Span } from './span.ts'

export type Heading = {
  readonly kind: 'heading'
  readonly level: 1 | 2 | 3 | 4 | 5 | 6
  readonly text: string
  readonly span: Span
}

export type Paragraph = {
  readonly kind: 'paragraph'
  readonly text: string
  readonly span: Span
  readonly segmentMap: ReadonlyArray<SegmentOffset>
}

// Maps a block-text offset to its source offset. Block text is the raw
// source minus BLOCK markers only (list bullets, blockquote `>` prefixes),
// so a paragraph or list item has a single entry and a blockquote one entry
// per quoted line. Inline markup is never stripped.
export type SegmentOffset = {
  readonly textOffset: number
  readonly sourceOffset: number
}

export type ListItem = {
  readonly kind: 'list_item'
  readonly text: string
  readonly span: Span
  readonly segmentMap: ReadonlyArray<SegmentOffset>
  readonly ordered: boolean
  readonly markerSpan: Span
}

export type Blockquote = {
  readonly kind: 'blockquote'
  readonly text: string
  readonly span: Span
  readonly segmentMap: ReadonlyArray<SegmentOffset>
}

export type Row = {
  readonly cells: ReadonlyArray<string>
  readonly cellSpans: ReadonlyArray<Span>
  readonly span: Span
}

export type Table = {
  readonly kind: 'table'
  readonly span: Span
  readonly header: Row
  readonly rows: ReadonlyArray<Row>
}

export type Fence = {
  readonly kind: 'fence'
  readonly span: Span
  readonly info: string
  readonly body: string
  readonly bodySpan: Span
}

// An image block (ADR 0023): a paragraph that is nothing but one Markdown
// image, `![alt](target "title")`. It attaches to the step before it the way a
// table or a doc string does. `target` is the link destination as written.
export type Image = {
  readonly kind: 'image'
  readonly span: Span
  readonly alt: string
  readonly target: string
  readonly targetSpan: Span
  readonly title?: string
}

export type ThematicBreak = {
  readonly kind: 'thematic_break'
  readonly span: Span
}

// An HTML comment block (ADR 0020): a line that starts with `<!--` (after up
// to three spaces) opens it, and the line holding `-->` ends it, as in
// CommonMark. It is not prose, not a delimiter, and never part of a
// neighbouring paragraph. `text` is what sits between `<!--` and `-->`.
export type Comment = {
  readonly kind: 'comment'
  readonly text: string
  readonly span: Span
}

export type Block =
  | Heading
  | Paragraph
  | ListItem
  | Blockquote
  | Table
  | Fence
  | Image
  | ThematicBreak
  | Comment

// A comment whose whole content is `@name` tokens (ADR 0020), and what the
// block after it made it tag:
// - `oath`: it sits above the oath's first heading, so every example carries it;
// - `section`: the heading after it, with its subsections;
// - `example`: the candidate after it — `example` is its index in `examples`;
// - `nothing`: anything else followed it, or nothing did.
export type TagComment = {
  readonly tags: ReadonlyArray<string>
  readonly span: Span
  readonly target: 'oath' | 'section' | 'example' | 'nothing'
  readonly example?: number
}

export type Example = {
  // The chain of heading texts above this block, outer→inner. An example
  // directly at file scope (no enclosing heading) has an empty stack. The
  // runtime turns this into nested `describe` calls.
  readonly scopeStack: ReadonlyArray<string>
  readonly span: Span
  // Always non-empty. First entry is the candidate primary block
  // (paragraph / list_item / blockquote). Any trailing tables, fences or images are
  // appended by the structurer so the planner can attach them to the last
  // matched step.
  readonly body: ReadonlyArray<Block>
  // True when a heading or thematic break (`---`) sits between this candidate
  // and the previous one — i.e. a syntactic delimiter separates them (also true
  // for the first candidate). The planner uses it to decide grouping: a matching
  // candidate with this true always starts a new example, also where it would
  // otherwise continue the open one (after a table, a doc string, a reference
  // block or a list item). See ADR 0012 and ADR 0022.
  readonly precededByDelimiter: boolean
  // The tags this candidate carries (ADR 0020): its own tag comment's, its
  // enclosing sections', and the oath's — sorted, de-duplicated.
  readonly tags: ReadonlyArray<string>
}

export type Doc = {
  readonly path: string
  readonly source: string
  readonly examples: ReadonlyArray<Example>
  readonly orphanAttachments: ReadonlyArray<Table | Fence | Image>
  // Every heading in the document, in order: the outline a reference block's
  // anchor is resolved against (ADR 0016). Candidates still carry the chain
  // above them in `scopeStack`; this is the list itself, so the planner can
  // tell that two headings slug identically — which the chain cannot.
  readonly headings: ReadonlyArray<Heading>
  // Every tag comment, in order, with what it tags (ADR 0020).
  readonly tagComments: ReadonlyArray<TagComment>
}
