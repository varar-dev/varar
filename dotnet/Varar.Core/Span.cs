using System.Collections.Immutable;

namespace Varar.Core;

/// <summary>
/// A source range, in <b>UTF-16 code units</b> (offsets) plus 1-based line/column.
/// Port of <c>span.ts</c>. C# <see cref="string"/> is UTF-16 code-unit indexed, so
/// <c>source[i]</c> counts the same units as the reference's <c>charCodeAt(i)</c> —
/// no conversion layer is needed (see <c>CucumberOffsetTests</c>).
/// </summary>
public sealed record Span(
    int StartOffset,
    int EndOffset,
    int StartLine,
    int StartCol,
    int EndLine,
    int EndCol)
{
    /// <summary>
    /// The span of <paramref name="startOffset"/>..<paramref name="endOffset"/> in an indexed source:
    /// two binary searches, however long the source.
    /// </summary>
    public static Span At(LineIndex lines, int startOffset, int endOffset)
    {
        var (startLine, startCol) = lines.LineCol(startOffset);
        var (endLine, endCol) = lines.LineCol(endOffset);
        return new Span(startOffset, endOffset, startLine, startCol, endLine, endCol);
    }

    /// <summary>
    /// One span from a source nobody has indexed. Anything taking more than a handful of spans from
    /// the same source should build a <see cref="LineIndex"/> once and call <see cref="At"/>.
    /// </summary>
    public static Span FromOffsets(string source, int startOffset, int endOffset) =>
        At(LineIndex.Of(source), startOffset, endOffset);
}

/// <summary>
/// The offset at which each line of a source starts, ascending; entry 0 is always 0. Built once per
/// source so that every span taken from it costs a binary search instead of a walk from the first
/// character — a walk per span made parsing quadratic in the length of the oath (#130). Port of
/// <c>LineIndex</c> in span.ts.
/// </summary>
public sealed record LineIndex(ImmutableArray<int> Starts)
{
    public static LineIndex Of(string source)
    {
        var starts = ImmutableArray.CreateBuilder<int>();
        starts.Add(0);
        for (int i = source.IndexOf('\n'); i != -1; i = source.IndexOf('\n', i + 1))
        {
            starts.Add(i + 1);
        }

        return new LineIndex(starts.ToImmutable());
    }

    /// <summary>
    /// 1-based line and column of <paramref name="offset"/>: the last line starting at or before it.
    /// A newline belongs to the line it ends, so the offset just past it is column 1 of the next line.
    /// </summary>
    public (int Line, int Col) LineCol(int offset)
    {
        int lo = 0;
        int hi = Starts.Length - 1;
        while (lo < hi)
        {
            int mid = (lo + hi + 1) >> 1;
            if (Starts[mid] <= offset)
            {
                lo = mid;
            }
            else
            {
                hi = mid - 1;
            }
        }

        return (lo + 1, Math.Max(offset, 0) - Starts[lo] + 1);
    }
}
