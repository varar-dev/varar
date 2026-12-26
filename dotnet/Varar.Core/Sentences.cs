using System.Collections.Immutable;
using System.Text;
using System.Text.RegularExpressions;

namespace Varar.Core;

/// <summary>
/// One sentence of a block's text, as the matcher sees it. A soft line break (a plain newline inside a
/// paragraph, which Markdown renders as a space) is not a boundary: the line break and the spaces around
/// it read as one space in <see cref="Text"/>, so a step expression can span a wrapped line. Because
/// collapsing changes the text's length, <see cref="Offsets"/> maps a position in <see cref="Text"/> back
/// to the block text: use <see cref="Sentences.BlockOffset"/>. <see cref="StartOffset"/> and
/// <see cref="EndOffset"/> are where the trimmed sentence starts and ends in the block text.
/// </summary>
public sealed record Sentence(string Text, int StartOffset, int EndOffset, ImmutableArray<SentenceOffset> Offsets);

/// <summary>
/// Where a stretch of a sentence's text starts in the block text. The first entry is always
/// <c>(0, StartOffset)</c>; every soft line break adds one after the space it became.
/// </summary>
public sealed record SentenceOffset(int TextOffset, int BlockOffset);

public static class Sentences
{
    private static readonly HashSet<string> Abbreviations = new(StringComparer.Ordinal)
    {
        "e.g.", "i.e.", "etc.", "cf.", "vs.",
    };

    // A soft line break and the spaces or tabs around it: one space in a sentence.
    private static readonly Regex SoftBreak = new(@"[ \t]*\n[ \t]*", RegexOptions.CultureInvariant);

    /// <summary>
    /// Splits block text into sentences on <c>.</c>/<c>!</c>/<c>?</c> and on hard line breaks (a line
    /// ending in a backslash or two or more spaces, or followed by a blank line), leaving terminators
    /// inside backtick spans, double-quoted strings, numbers, and known abbreviations alone. Any other
    /// newline is a soft line break and stays inside the sentence. Port of <c>sentences.ts</c>.
    /// </summary>
    public static ImmutableArray<Sentence> Split(string text)
    {
        var outp = ImmutableArray.CreateBuilder<Sentence>();
        int i = 0;
        int segmentStart = 0;
        var skip = new bool[text.Length];

        // Mark backtick code spans and double-quoted strings as no-split zones.
        for (int j = 0; j < text.Length; j++)
        {
            char c = text[j];
            if (c == '`')
            {
                int close = text.IndexOf('`', j + 1);
                if (close == -1)
                {
                    break;
                }

                for (int k = j; k <= close; k++)
                {
                    skip[k] = true;
                }

                j = close;
            }
            else if (c == '"')
            {
                int close = text.IndexOf('"', j + 1);
                if (close == -1)
                {
                    break;
                }

                for (int k = j; k <= close; k++)
                {
                    skip[k] = true;
                }

                j = close;
            }
        }

        while (i < text.Length)
        {
            if (skip[i])
            {
                i++;
                continue;
            }

            char ch = text[i];
            bool terminator = ch == '.' || ch == '!' || ch == '?';
            if ((terminator && !(ch == '.' && IsInsideNumberOrAbbrev(text, i))) || IsHardBreak(text, i))
            {
                // A terminator belongs to its sentence; a hard break's backslash is markup.
                int end = terminator ? i + 1 : i > 0 && text[i - 1] == '\\' ? i - 1 : i;
                PushSegment(outp, text, segmentStart, end);
                i = terminator ? i + 1 : i;
                while (i < text.Length && IsSpace(text[i]))
                {
                    i++;
                }

                segmentStart = i;
                continue;
            }

            i++;
        }

        PushSegment(outp, text, segmentStart, text.Length);
        return outp.ToImmutable();
    }

    private static void PushSegment(ImmutableArray<Sentence>.Builder outp, string text, int start, int end)
    {
        if (end <= start)
        {
            return;
        }

        var seg = text[start..end];
        var slice = seg.Trim();
        if (slice.Length == 0)
        {
            return;
        }

        int startOffset = start + (seg.Length - seg.TrimStart().Length);
        var offsets = ImmutableArray.CreateBuilder<SentenceOffset>();
        offsets.Add(new SentenceOffset(0, startOffset));
        var sentence = new StringBuilder();
        int last = 0;
        foreach (Match m in SoftBreak.Matches(slice))
        {
            sentence.Append(slice, last, m.Index - last).Append(' ');
            last = m.Index + m.Length;
            offsets.Add(new SentenceOffset(sentence.Length, startOffset + last));
        }

        sentence.Append(slice, last, slice.Length - last);
        outp.Add(new Sentence(sentence.ToString(), startOffset, startOffset + slice.Length, offsets.ToImmutable()));
    }

    /// <summary>Where <paramref name="textOffset"/> (a position in <c>sentence.Text</c>) is in the block text.</summary>
    public static int BlockOffset(Sentence sentence, int textOffset)
    {
        var at = sentence.Offsets.IsDefaultOrEmpty ? new SentenceOffset(0, sentence.StartOffset) : sentence.Offsets[0];
        if (!sentence.Offsets.IsDefaultOrEmpty)
        {
            foreach (var o in sentence.Offsets)
            {
                if (o.TextOffset > textOffset)
                {
                    break;
                }

                at = o;
            }
        }

        return at.BlockOffset + (textOffset - at.TextOffset);
    }

    /// <summary>
    /// The text of a block-text range as a sentence reads it: soft line breaks, and the spaces around
    /// them, as one space.
    /// </summary>
    public static string CollapseSoftBreaks(string text) => SoftBreak.Replace(text, " ");

    // A newline that ends a sentence: after a backslash, after two or more spaces, or before a blank
    // line (or the end of the text).
    private static bool IsHardBreak(string text, int i)
    {
        if (text[i] != '\n')
        {
            return false;
        }

        if (i >= 1 && text[i - 1] == '\\')
        {
            return true;
        }

        if (i >= 2 && text[i - 1] == ' ' && text[i - 2] == ' ')
        {
            return true;
        }

        int j = i + 1;
        while (j < text.Length && (text[j] == ' ' || text[j] == '\t'))
        {
            j++;
        }

        return j >= text.Length || text[j] == '\n';
    }

    private static bool IsSpace(char c) => c == ' ' || c == '\t' || c == '\n';

    private static bool IsInsideNumberOrAbbrev(string text, int dotPos)
    {
        char prev = dotPos - 1 >= 0 ? text[dotPos - 1] : '\0';
        char next = dotPos + 1 < text.Length ? text[dotPos + 1] : '\0';
        if (char.IsAsciiDigit(prev) && char.IsAsciiDigit(next))
        {
            return true;
        }

        foreach (var abbrev in Abbreviations)
        {
            int sliceStart = Math.Max(0, dotPos + 1 - abbrev.Length);
            if (text[sliceStart..(dotPos + 1)] == abbrev)
            {
                return true;
            }
        }

        return char.IsAsciiLetterLower(next);
    }
}
