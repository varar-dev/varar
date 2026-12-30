namespace Varar.Core;

public static class DocStringDiffs
{
    /// <summary>
    /// The label a doc-string cell carries in a <see cref="CellMismatch"/>, so its mismatch
    /// message reads <c>doc string: expected … but was …</c>.
    /// </summary>
    public const string DocStringLabel = "doc string";

    /// <summary>
    /// Compare a returned string against the fence body (exact, incl. trailing newline).
    /// A doc string is ONE CELL, compared whole, so a difference is an ordinary
    /// <see cref="CellMismatch"/> and the executor throws the same <see cref="CellMismatchError"/> as
    /// any other cell. The two texts are quoted: a doc string routinely differs only in
    /// whitespace, and bare text would render a missing trailing newline as no difference at all.
    /// </summary>
    public static CellMismatch? CompareDocString(Value? returned, string content, Span span)
    {
        if (returned is null)
        {
            return null;
        }

        if (returned is not VString s)
        {
            throw new ReturnShapeError($"expected a doc string (string), got {returned.TypeName}");
        }

        if (s.Str == content)
        {
            return null;
        }

        return new CellMismatch(
            DocStringLabel,
            span,
            new Side(content, Quote(content)),
            new Side(s.Str, Quote(s.Str)))
        {
            Replacement = FitsFence(s.Str) ? s.Str : null,
        };
    }

    // Whether a fenced block can hold this content as written: every line ends with a newline,
    // and none could be read as the closing fence.
    private static bool FitsFence(string content)
    {
        if (content.Length > 0 && !content.EndsWith('\n'))
        {
            return false;
        }

        foreach (var line in content.Split('\n'))
        {
            int spaces = 0;
            while (spaces < line.Length && spaces < 3 && line[spaces] == ' ')
            {
                spaces++;
            }

            var rest = line.AsSpan(spaces);
            if (rest.StartsWith("```") || rest.StartsWith("~~~"))
            {
                return false;
            }
        }

        return true;
    }

    private static string Quote(string s)
    {
        var b = new System.Text.StringBuilder(s.Length + 2);
        b.Append('"');
        foreach (var c in s)
        {
            switch (c)
            {
                case '\\': b.Append("\\\\"); break;
                case '"': b.Append("\\\""); break;
                case '\n': b.Append("\\n"); break;
                case '\r': b.Append("\\r"); break;
                case '\t': b.Append("\\t"); break;
                case '\b': b.Append("\\b"); break;
                case '\f': b.Append("\\f"); break;
                default:
                    if (c < 0x20)
                    {
                        b.Append($"\\u{(int)c:x4}");
                    }
                    else
                    {
                        b.Append(c);
                    }

                    break;
            }
        }

        return b.Append('"').ToString();
    }
}
