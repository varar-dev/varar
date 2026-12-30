using System.Collections.Immutable;

namespace Varar.Core;

// The immutable Markdown AST. Port of ast.ts. Block subtypes carry the `kind`
// discriminant via their type; the conformance projection re-emits it as a string.

/// <summary>Maps a block-text offset to its source offset (block markers stripped, inline kept).</summary>
public sealed record SegmentOffset(int TextOffset, int SourceOffset);

/// <summary>A table row: trimmed cells plus each cell's trimmed-text source span.</summary>
public sealed record Row(ImmutableArray<string> Cells, ImmutableArray<Span> CellSpans, Span Span);

public abstract record Block
{
    /// <summary>The wire discriminant emitted into doc.json.</summary>
    public abstract string Kind { get; }

    public abstract Span Span { get; }
}

public sealed record Heading(int Level, string Text, Span Span) : Block
{
    public override string Kind => "heading";

    public override Span Span { get; } = Span;
}

public sealed record Paragraph(string Text, Span Span, ImmutableArray<SegmentOffset> SegmentMap) : Block
{
    public override string Kind => "paragraph";

    public override Span Span { get; } = Span;
}

public sealed record ListItem(
    string Text,
    Span Span,
    ImmutableArray<SegmentOffset> SegmentMap,
    bool Ordered,
    Span MarkerSpan) : Block
{
    public override string Kind => "list_item";

    public override Span Span { get; } = Span;
}

public sealed record Blockquote(string Text, Span Span, ImmutableArray<SegmentOffset> SegmentMap) : Block
{
    public override string Kind => "blockquote";

    public override Span Span { get; } = Span;
}

public sealed record Table(Span Span, Row Header, ImmutableArray<Row> Rows) : Block
{
    public override string Kind => "table";

    public override Span Span { get; } = Span;
}

public sealed record Fence(Span Span, string Info, string Body, Span BodySpan) : Block
{
    public override string Kind => "fence";

    public override Span Span { get; } = Span;
}

/// <summary>
/// A paragraph that is nothing but one image (ADR 0023): the slot of the step before it.
/// <c>Target</c> is the destination as written, without <c>&lt;…&gt;</c>; <c>TargetSpan</c> is where
/// it sits in the source. <c>Title</c> is null when the image has none.
/// </summary>
public sealed record Image(Span Span, string Alt, string Target, Span TargetSpan, string? Title = null) : Block
{
    public override string Kind => "image";

    public override Span Span { get; } = Span;
}

public sealed record ThematicBreak(Span Span) : Block
{
    public override string Kind => "thematic_break";

    public override Span Span { get; } = Span;
}

/// <summary>
/// An HTML comment block (ADR 0020): a line that starts with <c>&lt;!--</c> (after up to three
/// spaces) opens it, and the line holding <c>--&gt;</c> ends it, as in CommonMark. It is not prose,
/// not a delimiter, and never part of a neighbouring paragraph. <c>Text</c> is what sits between
/// <c>&lt;!--</c> and <c>--&gt;</c>, plus anything after <c>--&gt;</c> on its line.
/// </summary>
public sealed record Comment(string Text, Span Span) : Block
{
    public override string Kind => "comment";

    public override Span Span { get; } = Span;
}

/// <summary>
/// A comment whose whole content is <c>@name</c> tokens (ADR 0020), and what the block after it
/// made it tag: <c>oath</c> (it sits above the oath's first heading, so every example carries it),
/// <c>section</c> (the heading after it, with its subsections), <c>example</c> (the candidate after
/// it — <c>Example</c> is its index in <see cref="Doc.Examples"/>), or <c>nothing</c> (anything
/// else followed it, or nothing did).
/// </summary>
public sealed record TagComment(ImmutableArray<string> Tags, Span Span, string Target, int? Example = null);

/// <summary>
/// A candidate example: the chain of enclosing heading texts (outer→inner), the span, a
/// non-empty body (a primary block, then any attached tables/fences), and whether a syntactic
/// delimiter (heading or thematic break) sits between this candidate and the previous one (also
/// true for the first candidate). The planner uses <c>PrecededByDelimiter</c> to group adjacent
/// matching candidates: a matching candidate with it <c>true</c> always starts a new example; with
/// it <c>false</c> it joins the open example only when the candidate before it leaves that example
/// open (it ends with a table or doc string, is a reference block, or both are list items). See
/// ADR 0012 and ADR 0022.
/// </summary>
public sealed record Example(
    ImmutableArray<string> ScopeStack,
    Span Span,
    ImmutableArray<Block> Body,
    bool PrecededByDelimiter,
    ImmutableArray<string> Tags = default)
{
    /// <summary>
    /// The tags this candidate carries (ADR 0020): its own tag comment's, its enclosing sections',
    /// and the oath's — sorted, de-duplicated.
    /// </summary>
    public ImmutableArray<string> Tags { get; init; } = Tags.IsDefault ? [] : Tags;
}

/// <summary>
/// The parsed document. <c>Source</c> is kept for the runner but not projected to doc.json.
/// <c>Headings</c> is every heading in the document, in order: the outline a reference block's
/// anchor is resolved against (ADR 0016). Candidates still carry the chain above them in
/// <c>ScopeStack</c>; this is the list itself, so the planner can tell that two headings slug
/// identically — which the chain cannot.
/// </summary>
public sealed record Doc(
    string Path,
    string Source,
    ImmutableArray<Example> Examples,
    ImmutableArray<Block> OrphanAttachments,
    ImmutableArray<Heading> Headings,
    ImmutableArray<TagComment> TagComments = default)
{
    /// <summary>Every tag comment, in order, with what it tags (ADR 0020).</summary>
    public ImmutableArray<TagComment> TagComments { get; init; } = TagComments.IsDefault ? [] : TagComments;
}

/// <summary>A raw source line: its text and source offsets.</summary>
public sealed record RawLine(string Text, int StartOffset, int EndOffset);
