using Varar.Core;
using Xunit;

namespace Varar.Core.Tests;

// Translated from span.test.ts.
public class SpanTests
{
    [Fact]
    public void ComputesLineAndColumnForSingleLineSource()
    {
        var span = Span.FromOffsets("hello world", 6, 11);
        Assert.Equal(new Span(6, 11, 1, 7, 1, 12), span);
    }

    [Fact]
    public void HandlesMultiLineSources()
    {
        // 'two' starts at offset 14, ends at 17 in "line one\nline two\nline three".
        var span = Span.FromOffsets("line one\nline two\nline three", 14, 17);
        Assert.Equal(new Span(14, 17, 2, 6, 2, 9), span);
    }

    [Fact]
    public void HandlesRangeCrossingANewline()
    {
        // From offset 1 ('b') to 4 ('d') in "ab\ncd".
        var span = Span.FromOffsets("ab\ncd", 1, 4);
        Assert.Equal(new Span(1, 4, 1, 2, 2, 2), span);
    }

    [Fact]
    public void CountsAstralCharactersAsTwoUtf16Units()
    {
        // "😀x": the emoji is 2 UTF-16 units, so 'x' sits at offset 2, column 3.
        var span = Span.FromOffsets("😀x", 2, 3);
        Assert.Equal(new Span(2, 3, 1, 3, 1, 4), span);
    }

    public static TheoryData<string> Sources() =>
    [
        string.Empty,
        "\n",
        "hello world",
        "line one\nline two\nline three\n",
        "\n\nblank lines first\n\n",
        "crème brûlée\nà la carte\nçà et là",
        "😀\n😀x\nx😀y\n\n😀😀\n",
        "- A user 😀 opens the café.\n| r1 | p1 | ✓ |\n",
    ];

    // The walk Span.FromOffsets did before sources were indexed (#130): count every UTF-16 unit
    // from the first one. The index must answer exactly what it answered, at every offset in the
    // source — including the ones between the two halves of a surrogate pair.
    [Theory]
    [MemberData(nameof(Sources))]
    public void TheLineIndexAnswersWhatTheWalkFromTheFirstCharacterAnswered(string source)
    {
        var lines = LineIndex.Of(source);
        for (int start = -2; start <= source.Length; start++)
        {
            for (int end = Math.Max(start, 0); end <= source.Length; end++)
            {
                var (startLine, startCol) = Walk(source, start);
                var (endLine, endCol) = Walk(source, end);
                var walked = new Span(start, end, startLine, startCol, endLine, endCol);
                Assert.Equal(walked, Span.At(lines, start, end));
                Assert.Equal(walked, Span.FromOffsets(source, start, end));
            }
        }
    }

    // Past the end the walk ran off the string; the index carries on along the last line, as the
    // reference's binary search does.
    [Theory]
    [MemberData(nameof(Sources))]
    public void AnOffsetPastTheEndCountsOnAlongTheLastLine(string source)
    {
        var lines = LineIndex.Of(source);
        var (lastLine, lastCol) = Walk(source, source.Length);
        for (int past = 1; past <= 3; past++)
        {
            Assert.Equal((lastLine, lastCol + past), lines.LineCol(source.Length + past));
        }
    }

    [Fact]
    public void TheIndexHoldsTheOffsetEachLineStartsAt()
    {
        Assert.Equal([0], LineIndex.Of(string.Empty).Starts);
        Assert.Equal([0, 3, 4], LineIndex.Of("ab\n\ncd").Starts);
        Assert.Equal([0, 3], LineIndex.Of("😀\n").Starts);
    }

    private static (int Line, int Col) Walk(string source, int offset)
    {
        int line = 1;
        int col = 1;
        for (int i = 0; i < offset; i++)
        {
            if (source[i] == '\n')
            {
                line++;
                col = 1;
            }
            else
            {
                col++;
            }
        }

        return (line, col);
    }
}
