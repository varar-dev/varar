package core

// AST node types produced by the scanner/structurer — port of ast.ts / ast.rs.
// Pure data; the sealed Block/TableOrFence unions become a Go interface with a
// closed set of implementers (type-switched in the conformance projection).
// Immutability is by convention — fields are never mutated after construction.

// SegmentOffset maps a block-text offset to its source offset (both UTF-16).
type SegmentOffset struct {
	TextOffset   int
	SourceOffset int
}

// Heading is a markdown heading (`#`..`######`); Level is 1–6.
type Heading struct {
	Level int
	Text  string
	Span  Span
}

// Paragraph is a markdown paragraph.
type Paragraph struct {
	Text       string
	Span       Span
	SegmentMap []SegmentOffset
}

// ListItem is a single list item (`-`/`*` or numbered).
type ListItem struct {
	Text       string
	Span       Span
	SegmentMap []SegmentOffset
	Ordered    bool
	MarkerSpan Span
}

// Blockquote is a markdown blockquote (`>`).
type Blockquote struct {
	Text       string
	Span       Span
	SegmentMap []SegmentOffset
}

// Row is one row of a table: Cells and CellSpans are parallel, same-length.
type Row struct {
	Cells     []string
	CellSpans []Span
	Span      Span
}

// Table is a markdown table: a header Row plus zero or more data rows.
type Table struct {
	Span   Span
	Header Row
	Rows   []Row
}

// Fence is a fenced code block; Info is the text after the opening fence.
type Fence struct {
	Span     Span
	Info     string
	Body     string
	BodySpan Span
}

// ThematicBreak is a thematic break (`---`/`***`/`___`).
// Image is a paragraph that is nothing but one image (ADR 0023): the slot of
// the step before it. Target is the destination as written, without `<…>`;
// TargetSpan is where it sits in the source. Title is nil when the image has
// none.
type Image struct {
	Span       Span
	Alt        string
	Target     string
	TargetSpan Span
	Title      *string
}

type ThematicBreak struct {
	Span Span
}

// Comment is an HTML comment block (ADR 0020): a line that starts with `<!--`
// (after up to three spaces) opens it, and the line holding `-->` ends it, as
// in CommonMark. It is not prose, not a delimiter, and never part of a
// neighbouring paragraph. Text is what sits between `<!--` and `-->` (plus
// anything after `-->` on its line).
type Comment struct {
	Text string
	Span Span
}

// Block is a markdown block node — the closed union the structurer matches over.
// Only the eight types in this file implement it.
type Block interface {
	blockSpan() Span
}

func (h Heading) blockSpan() Span       { return h.Span }
func (p Paragraph) blockSpan() Span     { return p.Span }
func (l ListItem) blockSpan() Span      { return l.Span }
func (b Blockquote) blockSpan() Span    { return b.Span }
func (t Table) blockSpan() Span         { return t.Span }
func (f Fence) blockSpan() Span         { return f.Span }
func (i Image) blockSpan() Span         { return i.Span }
func (t ThematicBreak) blockSpan() Span { return t.Span }
func (c Comment) blockSpan() Span       { return c.Span }

// blockSpanOf returns a block's source span.
func blockSpanOf(b Block) Span { return b.blockSpan() }

// Example is one matched example: the heading scope above it (outer→inner) plus
// its body blocks (first is the candidate primary block, then any attachments).
type Example struct {
	ScopeStack []string
	Span       Span
	Body       []Block
	// PrecededByDelimiter is true when a heading or thematic break (`---`) sits
	// between this candidate and the previous one — a syntactic delimiter
	// separates them (also true for the first candidate). The planner uses it to
	// decide grouping: a matching candidate with this true always starts a new
	// example; with it false, the candidate before it decides whether it joins
	// the open one. See ADR 0012 and ADR 0022.
	PrecededByDelimiter bool
	// Tags are the tags this candidate carries (ADR 0020): its own tag
	// comment's, its enclosing sections' and the oath's — sorted, de-duplicated.
	Tags []string
}

// TagTarget is what a tag comment tags (ADR 0020).
type TagTarget string

const (
	// TagTargetOath: it sits above the oath's first heading, so every example
	// carries it.
	TagTargetOath TagTarget = "oath"
	// TagTargetSection: the heading after it, with its subsections.
	TagTargetSection TagTarget = "section"
	// TagTargetExample: the candidate after it (TagComment.Example).
	TagTargetExample TagTarget = "example"
	// TagTargetNothing: anything else followed it, or nothing did.
	TagTargetNothing TagTarget = "nothing"
)

// TagComment is a comment whose whole content is `@name` tokens (ADR 0020),
// and what the block after it made it tag. Example is the index in
// Doc.Examples of the candidate it tags, set only when Target is
// TagTargetExample.
type TagComment struct {
	Tags    []string
	Span    Span
	Target  TagTarget
	Example *int
}

// Doc is a parsed source file: its matched examples plus unattached
// table/fence blocks (each of which is a Table or Fence), and every heading in
// source order — the same Heading blocks the scanner produced, kept so the
// planner can tell whether a reference anchor names one section or several
// (ADR 0016).
type Doc struct {
	Path              string
	Source            string
	Examples          []Example
	OrphanAttachments []Block
	Headings          []Heading
	// TagComments is every tag comment, in order, with what it tags (ADR 0020).
	TagComments []TagComment
}
