using System.Collections.Immutable;
using System.Text.RegularExpressions;

namespace Varar.Core;

/// <summary>
/// The line-based Markdown block scanner. Port of <c>scanner.ts</c>. Built-in rules are tried at
/// each non-blank line; the built-ins fall through to a paragraph.
/// </summary>
public static partial class Scanner
{
    [GeneratedRegex(@"^\s*([-*_])(\s*\1){2,}\s*$")]
    private static partial Regex ThematicRe();

    [GeneratedRegex(@"^(\s*)([-*+])\s+(.*)$")]
    private static partial Regex UlRe();

    [GeneratedRegex(@"^(\s*)(\d+)([.)])\s+(.*)$")]
    private static partial Regex OlRe();

    [GeneratedRegex(@"^>\s?(.*)$")]
    private static partial Regex BqRe();

    [GeneratedRegex(@"^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$")]
    private static partial Regex HeadingRe();

    [GeneratedRegex(@"^(`{3,})\s*(\S*)\s*$")]
    private static partial Regex FenceRe();

    [GeneratedRegex(@"^\|(.+)\|\s*$")]
    private static partial Regex RowRe();

    [GeneratedRegex(@"^ {0,3}\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$")]
    private static partial Regex DelimRe();

    [GeneratedRegex(@"^ {0,3}\S")]
    private static partial Regex HeaderRowRe();

    [GeneratedRegex(@"^ {0,3}<!--")]
    private static partial Regex CommentRe();

    [GeneratedRegex(@"^#{1,6}\s+")]
    private static partial Regex HeadingStartRe();

    /// <summary>Scans a source nobody has indexed yet.</summary>
    public static ImmutableArray<Block> Scan(string source) => Scan(source, LineIndex.Of(source));

    /// <summary>
    /// Scans <paramref name="source"/>, taking every span from <paramref name="index"/> — built once
    /// per source, so a span costs a binary search rather than a walk from the first character.
    /// </summary>
    public static ImmutableArray<Block> Scan(string source, LineIndex index)
    {
        var blocks = ImmutableArray.CreateBuilder<Block>();
        var lines = SplitLines(source, index);

        int i = 0;
        while (i < lines.Count)
        {
            var line = lines[i];
            if (string.IsNullOrWhiteSpace(line.Text))
            {
                i++;
                continue;
            }

            var fence = TryFence(source, index, lines, i);
            if (fence is not null)
            {
                blocks.Add(fence.Block);
                i = fence.Next;
                continue;
            }

            var comment = TryComment(source, index, lines, i);
            if (comment is not null)
            {
                blocks.Add(comment.Block);
                i = comment.Next;
                continue;
            }

            var table = TryTable(index, lines, i);
            if (table is not null)
            {
                blocks.Add(table.Block);
                i = table.Next;
                continue;
            }

            var thematic = TryThematic(index, line);
            if (thematic is not null)
            {
                blocks.Add(thematic);
                i++;
                continue;
            }

            var blockquote = TryBlockquote(index, lines, i);
            if (blockquote is not null)
            {
                blocks.Add(blockquote.Block);
                i = blockquote.Next;
                continue;
            }

            var heading = TryHeading(index, line);
            if (heading is not null)
            {
                blocks.Add(heading);
                i++;
                continue;
            }

            var listItem = TryListItem(index, line);
            if (listItem is not null)
            {
                blocks.Add(listItem);
                i++;
                continue;
            }

            var (paragraph, next) = ConsumeParagraph(source, index, lines, i);
            blocks.Add(ImageOf(index, paragraph) ?? paragraph);
            i = next;
        }

        return blocks.ToImmutable();
    }

    // The lines are the ones the index already found: line k runs from its start to just before the
    // next line's start (its newline excluded), the last one to the end of the source.
    private static List<RawLine> SplitLines(string source, LineIndex index)
    {
        var starts = index.Starts;
        var outp = new List<RawLine>(starts.Length);
        for (int k = 0; k < starts.Length; k++)
        {
            int start = starts[k];
            int end = k + 1 < starts.Length ? starts[k + 1] - 1 : source.Length;
            outp.Add(new RawLine(source[start..end], start, end));
        }

        return outp;
    }

    private static Block? TryThematic(LineIndex index, RawLine line)
    {
        if (!ThematicRe().IsMatch(line.Text))
        {
            return null;
        }

        return new ThematicBreak(Span.At(index, line.StartOffset, line.EndOffset));
    }

    private static Block? TryHeading(LineIndex index, RawLine line)
    {
        var m = HeadingRe().Match(line.Text);
        if (!m.Success)
        {
            return null;
        }

        string hashes = m.Groups[1].Value;
        string text = m.Groups[2].Value.Trim();
        int level = hashes.Length;
        return new Heading(level, text, Span.At(index, line.StartOffset, line.EndOffset));
    }

    private static Block? TryListItem(LineIndex index, RawLine line)
    {
        var ul = UlRe().Match(line.Text);
        if (ul.Success)
        {
            string text = ul.Groups[3].Value;
            int markerStart = line.StartOffset + ul.Groups[1].Value.Length;
            int markerEnd = markerStart + ul.Groups[2].Value.Length;
            int textStart = line.StartOffset + line.Text.IndexOf(text, StringComparison.Ordinal);
            return new ListItem(
                text,
                Span.At(index, line.StartOffset, line.EndOffset),
                [new SegmentOffset(0, textStart)],
                Ordered: false,
                Span.At(index, markerStart, markerEnd));
        }

        var ol = OlRe().Match(line.Text);
        if (ol.Success)
        {
            string text = ol.Groups[4].Value;
            int markerStart = line.StartOffset + ol.Groups[1].Value.Length;
            int markerEnd = markerStart + ol.Groups[2].Value.Length + ol.Groups[3].Value.Length;
            int textStart = line.StartOffset + line.Text.IndexOf(text, StringComparison.Ordinal);
            return new ListItem(
                text,
                Span.At(index, line.StartOffset, line.EndOffset),
                [new SegmentOffset(0, textStart)],
                Ordered: true,
                Span.At(index, markerStart, markerEnd));
        }

        return null;
    }

    private static BlockMatch? TryBlockquote(LineIndex index, IReadOnlyList<RawLine> lines, int startIdx)
    {
        var first = lines[startIdx];
        var m = BqRe().Match(first.Text);
        if (!m.Success)
        {
            return null;
        }

        string firstSegment = m.Groups[1].Value;
        var segments = new List<string> { firstSegment };
        var segmentMap = ImmutableArray.CreateBuilder<SegmentOffset>();
        segmentMap.Add(new SegmentOffset(0, first.StartOffset + first.Text.IndexOf(firstSegment, StringComparison.Ordinal)));
        int joinedTextOffset = firstSegment.Length;

        int i = startIdx + 1;
        int endOffset = first.EndOffset;
        while (i < lines.Count)
        {
            var ln = lines[i];
            var next = BqRe().Match(ln.Text);
            if (!next.Success)
            {
                break;
            }

            string segment = next.Groups[1].Value;
            joinedTextOffset += 1; // newline separator
            segmentMap.Add(new SegmentOffset(joinedTextOffset, ln.StartOffset + ln.Text.IndexOf(segment, StringComparison.Ordinal)));
            segments.Add(segment);
            joinedTextOffset += segment.Length;
            endOffset = ln.EndOffset;
            i++;
        }

        var quote = new Blockquote(
            string.Join("\n", segments),
            Span.At(index, first.StartOffset, endOffset),
            segmentMap.ToImmutable());
        return new BlockMatch(quote, i);
    }

    // ADR 0023: a paragraph that is nothing but one image. The destination has no whitespace or
    // parentheses (or sits in `<…>`); the optional title is in double or single quotes. A paragraph
    // with anything else in it stays a paragraph.
    [GeneratedRegex("""^!\[([^\]]*)\]\(\s*(<[^<>]*>|[^\s()<>]+)(?:\s+(?:"([^"]*)"|'([^']*)'))?\s*\)$""")]
    private static partial Regex ImageRe();

    private static Block? ImageOf(LineIndex index, Block block)
    {
        if (block is not Paragraph paragraph)
        {
            return null;
        }

        var text = paragraph.Text.Trim();
        var m = ImageRe().Match(text);
        if (!m.Success)
        {
            return null;
        }

        var alt = m.Groups[1].Value;
        var written = m.Groups[2];
        bool bracketed = written.Value.StartsWith('<');
        var target = bracketed ? written.Value[1..^1] : written.Value;
        int start = paragraph.Span.StartOffset
            + paragraph.Text.IndexOf(text, StringComparison.Ordinal)
            + written.Index
            + (bracketed ? 1 : 0);
        string? title = m.Groups[3].Success ? m.Groups[3].Value
            : m.Groups[4].Success ? m.Groups[4].Value
            : null;
        return new Image(paragraph.Span, alt, target, Span.At(index, start, start + target.Length), title);
    }

    private static (Block Paragraph, int Next) ConsumeParagraph(
        string source,
        LineIndex index,
        IReadOnlyList<RawLine> lines,
        int startIdx)
    {
        var first = lines[startIdx];
        int endIdx = startIdx;
        while (endIdx + 1 < lines.Count)
        {
            var candidate = lines[endIdx + 1];
            if (string.IsNullOrWhiteSpace(candidate.Text))
            {
                break;
            }

            if (StartsAnotherBlock(candidate.Text))
            {
                break;
            }

            if (RowRe().IsMatch(candidate.Text) || StartsTable(lines, endIdx + 1))
            {
                break;
            }

            endIdx++;
        }

        var last = lines[endIdx];
        int startOffset = first.StartOffset;
        int endOffset = last.EndOffset;
        var paragraph = new Paragraph(
            Slice(source, startOffset, endOffset),
            Span.At(index, startOffset, endOffset),
            [new SegmentOffset(0, startOffset)]);
        return (paragraph, endIdx + 1);
    }

    /// <summary>True when the text opens a block that ends a paragraph or a table without a blank line.</summary>
    private static bool StartsAnotherBlock(string text) =>
        HeadingStartRe().IsMatch(text)
        || UlRe().IsMatch(text)
        || OlRe().IsMatch(text)
        || BqRe().IsMatch(text)
        || FenceRe().IsMatch(text)
        || ThematicRe().IsMatch(text)
        || CommentRe().IsMatch(text);

    // ADR 0020: an HTML comment block, as CommonMark has it — it opens on a line starting with
    // `<!--` (up to three spaces in), may interrupt a paragraph, and ends on the line holding `-->`
    // (the end of the source when none does).
    private static BlockMatch? TryComment(string source, LineIndex index, IReadOnlyList<RawLine> lines, int startIdx)
    {
        var start = lines[startIdx];
        if (!CommentRe().IsMatch(start.Text))
        {
            return null;
        }

        int open = start.StartOffset + start.Text.IndexOf("<!--", StringComparison.Ordinal) + 4;
        int i = startIdx;
        int close = -1;
        while (i < lines.Count)
        {
            var ln = lines[i];
            int from = i == startIdx ? open - ln.StartOffset : 0;
            int at = ln.Text.IndexOf("-->", from, StringComparison.Ordinal);
            if (at >= 0)
            {
                close = ln.StartOffset + at;
                break;
            }

            i++;
        }

        var last = lines[Math.Min(i, lines.Count - 1)];

        // Anything after `-->` on its line still belongs to the block; it makes the content more
        // than tags, so the text keeps it.
        string text = close >= 0
            ? Slice(source, open, close) + Slice(source, close + 3, last.EndOffset)
            : Slice(source, open, last.EndOffset);
        return new BlockMatch(new Comment(text, Span.At(index, start.StartOffset, last.EndOffset)), i + 1);
    }

    private static BlockMatch? TryFence(string source, LineIndex index, IReadOnlyList<RawLine> lines, int startIdx)
    {
        var start = lines[startIdx];
        var open = FenceRe().Match(start.Text);
        if (!open.Success)
        {
            return null;
        }

        string fenceMarker = open.Groups[1].Value;
        string info = open.Groups[2].Value.Trim();
        int i = startIdx + 1;
        int? bodyStart = null;
        int? bodyEnd = null;
        int endOffset = start.EndOffset;
        while (i < lines.Count)
        {
            var ln = lines[i];
            var close = FenceRe().Match(ln.Text);
            if (close.Success && close.Groups[1].Value.Length >= fenceMarker.Length)
            {
                endOffset = ln.EndOffset;
                break;
            }

            bodyStart ??= ln.StartOffset;
            bodyEnd = ln.EndOffset + 1; // include the newline that separates from the next line
            i++;
        }

        string body = bodyStart is not null && bodyEnd is not null ? Slice(source, bodyStart.Value, bodyEnd.Value) : string.Empty;
        var bodySpan = Span.At(index, bodyStart ?? start.EndOffset, bodyEnd ?? start.EndOffset);
        var fence = new Fence(
            Span.At(index, start.StartOffset, endOffset),
            info,
            body,
            bodySpan);
        return new BlockMatch(fence, i + 1);
    }

    /// <summary>
    /// True when the line at <paramref name="idx"/> is a table header: a delimiter row follows it.
    /// GFM makes the outer pipes of both optional. Without them the delimiter row still needs a pipe
    /// and as many columns as the header, so that text above a <c>---</c> is not taken for a table.
    /// </summary>
    private static bool StartsTable(IReadOnlyList<RawLine> lines, int idx)
    {
        if (idx + 1 >= lines.Count)
        {
            return false;
        }

        string header = lines[idx].Text;
        string delimiter = lines[idx + 1].Text;
        if (!DelimRe().IsMatch(delimiter) || !delimiter.Contains('|'))
        {
            return false;
        }

        if (!HeaderRowRe().IsMatch(header) || StartsAnotherBlock(header) || StartsAnotherBlock(delimiter))
        {
            return false;
        }

        return (RowRe().IsMatch(header) && RowRe().IsMatch(delimiter))
            || TableCells.ColumnCount(header) == TableCells.ColumnCount(delimiter);
    }

    /// <summary>
    /// Reads a table. Its body runs to a blank line or the start of another block, per GFM: any other
    /// line is a row, whatever pipes it has (#250).
    /// </summary>
    private static BlockMatch? TryTable(LineIndex index, IReadOnlyList<RawLine> lines, int startIdx)
    {
        if (!StartsTable(lines, startIdx))
        {
            return null;
        }

        var headerLine = lines[startIdx];
        var delimLine = lines[startIdx + 1];
        var (headerCells, headerSpans) = TableCells.ParseRowCells(headerLine.Text, headerLine.StartOffset, index);
        var header = new Row(headerCells, headerSpans, Span.At(index, headerLine.StartOffset, headerLine.EndOffset));

        var rows = ImmutableArray.CreateBuilder<Row>();
        int i = startIdx + 2;
        while (i < lines.Count)
        {
            var ln = lines[i];
            if (string.IsNullOrWhiteSpace(ln.Text) || StartsAnotherBlock(ln.Text))
            {
                break;
            }

            var (cells, spans) = TableCells.ParseRowCells(ln.Text, ln.StartOffset, index);
            rows.Add(new Row(cells, spans, Span.At(index, ln.StartOffset, ln.EndOffset)));
            i++;
        }

        int endOffset = rows.Count > 0 ? rows[^1].Span.EndOffset : delimLine.EndOffset;
        var table = new Table(Span.At(index, headerLine.StartOffset, endOffset), header, rows.ToImmutable());
        return new BlockMatch(table, i);
    }

    // Clamping slice, matching JS String.prototype.slice bounds behaviour.
    internal static string Slice(string s, int start, int end)
    {
        if (start < 0)
        {
            start = 0;
        }

        if (end > s.Length)
        {
            end = s.Length;
        }

        if (end < start)
        {
            end = start;
        }

        return s.Substring(start, end - start);
    }

    private sealed record BlockMatch(Block Block, int Next);
}
