using System.Collections.Immutable;

namespace Varar.Core;

public static class TableCells
{
    /// <summary>
    /// Splits a <c>| a | b |</c> row into trimmed cells and each trimmed cell's source span.
    /// Port of <c>table-cells.ts</c>. <paramref name="lineStart"/> is the row's start offset.
    /// The outer pipes and any indentation are optional, per GFM.
    /// </summary>
    public static (ImmutableArray<string> Cells, ImmutableArray<Span> CellSpans) ParseRowCells(
        string text,
        int lineStart,
        string source) => ParseRowCells(text, lineStart, LineIndex.Of(source));

    /// <summary>As above, taking the cell spans from an already-built <see cref="LineIndex"/>.</summary>
    public static (ImmutableArray<string> Cells, ImmutableArray<Span> CellSpans) ParseRowCells(
        string text,
        int lineStart,
        LineIndex lines)
    {
        var (inner, innerStart) = InnerRow(text);
        var cells = ImmutableArray.CreateBuilder<string>();
        var cellSpans = ImmutableArray.CreateBuilder<Span>();
        int cursor = 0;
        foreach (var seg in inner.Split('|'))
        {
            string trimmed = seg.Trim();
            int leading = seg.Length - seg.TrimStart().Length;
            int absStart = lineStart + innerStart + cursor + leading;
            cells.Add(trimmed);
            cellSpans.Add(Span.At(lines, absStart, absStart + trimmed.Length));
            cursor += seg.Length + 1; // +1 for the '|' delimiter
        }

        return (cells.ToImmutable(), cellSpans.ToImmutable());
    }

    /// <summary>The number of cells <c>ParseRowCells</c> finds in the row.</summary>
    internal static int ColumnCount(string text) => InnerRow(text).Inner.Split('|').Length;

    /// <summary>
    /// The row without its indentation and without the one outer pipe each end may have, and the
    /// offset it starts at.
    /// </summary>
    private static (string Inner, int Start) InnerRow(string text)
    {
        int start = text.Length - text.TrimStart().Length;
        if (start < text.Length && text[start] == '|')
        {
            start++;
        }

        string inner = text[start..].TrimEnd();
        return (inner.EndsWith('|') ? inner[..^1] : inner, start);
    }
}
