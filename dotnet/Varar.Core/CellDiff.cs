using System.Collections.Immutable;
using System.Globalization;
using System.Text;

namespace Varar.Core;

/// <summary>One header-bound cell check: the executor compares a step's returned cell against it.</summary>
public sealed record RowCheck(string Column, string Value, Span Span);

/// <summary>
/// One side of a mismatched cell: the value that was compared, and that value in the oath's
/// notation. <c>Value</c> is a <see cref="Core.Value"/> for an expression parameter, a string for
/// a cell compared as text, and a file for an image. <c>Fallback</c> is set when <c>Text</c> is
/// only a rendering of last resort: an adapter then shows the values rather than the text.
/// </summary>
public sealed record Side(object? Value, string Text, bool Fallback = false);

/// <summary>
/// A file the run produces: where it goes, relative to the project, what it is, and its bytes.
/// The shell writes it (ADR 0023).
/// </summary>
public sealed record FileContent(string Path, string MediaType, ImmutableArray<byte> Bytes);

/// <summary>
/// How a cell's two sides differ: in words, and optionally as a file (a picture of the difference
/// between two images).
/// </summary>
public sealed record Difference(string Summary, FileContent? File = null);

/// <summary>
/// One CELL whose two sides differ — the atomic value a sensor checks against the document. A cell
/// is a table cell, a header-bound row's cell, a value captured from a paragraph by an expression
/// parameter, a doc string or an image; all land here. <c>Label</c> names the cell (a header cell's
/// text, <c>cell N</c> for an inline capture, <c>doc string</c>, <c>image</c>).
/// </summary>
public sealed record CellMismatch(string Label, Span Span, Side Expected, Side Actual, Difference? Difference = null)
{
    /// <summary>
    /// The exact text that, put at <see cref="Span"/>, would make this cell pass (ADR 0024). Set
    /// only when the core knows it is in the oath's own notation: a table cell, a doc string's
    /// content, a parameter rendered by its type's format. Null for a fallback rendering, for an
    /// image (accepted by copying a file), and for a text the cell cannot hold.
    /// </summary>
    public string? Replacement { get; init; }

    /// <summary>A cell compared as text: the text is the value.</summary>
    public static CellMismatch OfText(string label, Span span, string expected, string actual) =>
        new(label, span, new Side(expected, expected), new Side(actual, actual))
        {
            Replacement = FitsTableCell(actual) ? actual : null,
        };

    /// <summary>
    /// Whether a table cell can hold this text as written: a cell reaches a step trimmed, ends at
    /// an unescaped <c>|</c>, and is one line.
    /// </summary>
    public static bool FitsTableCell(string text)
    {
        if (text != JsTrim(text) || text.Contains('\r') || text.Contains('\n'))
        {
            return false;
        }

        for (int i = 0; i < text.Length; i++)
        {
            if (text[i] == '|' && (i == 0 || text[i - 1] != '\\'))
            {
                return false;
            }
        }

        return true;
    }

    // What JavaScript's String.prototype.trim removes: white space and line terminators.
    private static string JsTrim(string text) => text.Trim().Trim('\uFEFF').Trim();

    /// <summary>
    /// The cell as a failure words it: its label, its two texts, and how they differ when the cell
    /// says.
    /// </summary>
    public string Message =>
        $"{Label}: expected {Expected.Text} but was {Actual.Text}" +
        (Difference is null ? string.Empty : $" ({Difference.Summary})");

    /// <summary>The file the actual side is, when it is one (ADR 0023).</summary>
    public FileContent? ActualFile => Actual.Value as FileContent;
}

/// <summary>
/// Thrown when one or more compared cells differ — an inline capture, a table cell, a header-bound
/// row's cell, a doc string or an image. <see cref="Cells"/> holds the cells that differ, only.
/// </summary>
public sealed class CellMismatchError(ImmutableArray<CellMismatch> cells)
    : Exception(string.Join("; ", cells.Select(c => c.Message)))
{
    public ImmutableArray<CellMismatch> Cells { get; } = cells;
}

/// <summary>The step returned the wrong type or shape (an author mistake, not a value diff).</summary>
public sealed class ReturnShapeError(string message) : Exception(message);

public static class CellDiffs
{
    /// <summary>Display rules for a cell's actual value. Port of <c>renderCellValue</c>.</summary>
    public static string RenderCellValue(Value value) => value switch
    {
        VString s => s.Str,
        VNull => "null",
        VBool b => b.Bool ? "true" : "false",
        VInt i => i.Int.ToString(CultureInfo.InvariantCulture),
        VFloat f => JsNumber(f.Float),
        _ => CompactJson(value), // port-native fallback, deliberately outside conformance
    };

    /// <summary>
    /// Compare a row step's returned object against the row's cells, answering the cells that
    /// differ. Port of <c>compareRow</c>.
    /// </summary>
    public static ImmutableArray<CellMismatch> CompareRow(Value? returned, ImmutableArray<RowCheck> checks)
    {
        if (returned is not VMap map)
        {
            return [];
        }

        CheckRecordColumns(map, [.. checks.Select(c => c.Column)], string.Empty);
        var diffs = ImmutableArray.CreateBuilder<CellMismatch>();
        foreach (var check in checks)
        {
            if (!map.Entries.TryGetValue(check.Column, out var value))
            {
                continue;
            }

            var actual = RenderCellValue(value);
            if (actual != check.Value)
            {
                diffs.Add(CellMismatch.OfText(check.Column, check.Span, check.Value, actual));
            }
        }

        return diffs.ToImmutable();
    }

    // A returned record checks only the columns it has (#114), so its keys must be columns of the
    // table — a misspelt key would otherwise check nothing — and it must have at least one, or it
    // checks nothing at all. VMap keys are unordered, so the first unknown key is taken in ordinal
    // order to keep the message deterministic.
    private static void CheckRecordColumns(VMap record, ImmutableArray<string> columns, string where)
    {
        var unknown = record.Entries.Keys
            .Order(StringComparer.Ordinal)
            .FirstOrDefault(key => !columns.Contains(key));
        if (unknown is not null)
        {
            throw new ReturnShapeError($"{where}unknown column \"{unknown}\"");
        }

        if (!columns.Any(record.Entries.ContainsKey))
        {
            throw new ReturnShapeError($"{where}returned no column of the table");
        }
    }

    /// <summary>
    /// Compare a whole-table step's return against the input table (the header row is labels, never
    /// compared), answering the cells that differ. Port of <c>compareTable</c>. A list of lists reproduces every column of every row; a
    /// list of records checks only the columns each record has (#114), so a table can carry columns
    /// for people alone. A record key that is no column, or a record with no column, is a
    /// <see cref="ReturnShapeError"/>.
    /// </summary>
    public static ImmutableArray<CellMismatch> CompareTable(Value? returned, Table input)
    {
        if (returned is null)
        {
            return [];
        }

        if (returned is not VList list)
        {
            throw new ReturnShapeError($"expected a table (array of rows), got {returned.TypeName}");
        }

        var columns = input.Header.Cells;
        var dataRows = input.Rows;
        if (list.Items.Length != dataRows.Length)
        {
            throw new ReturnShapeError($"expected {dataRows.Length} row(s), got {list.Items.Length}");
        }

        bool allArrays = list.Items.All(r => r is VList);
        bool allRecords = list.Items.All(r => r is VMap);
        if (!allArrays && !allRecords)
        {
            throw new ReturnShapeError("table rows must be all arrays or all objects");
        }

        var diffs = ImmutableArray.CreateBuilder<CellMismatch>();
        for (int i = 0; i < dataRows.Length; i++)
        {
            var row = dataRows[i];
            var ret = list.Items[i];
            if (allRecords)
            {
                CheckRecordColumns((VMap)ret, columns, $"row {i}: ");
            }

            if (allArrays && ((VList)ret).Items.Length != columns.Length)
            {
                throw new ReturnShapeError($"row {i}: expected {columns.Length} column(s), got {((VList)ret).Items.Length}");
            }

            for (int j = 0; j < columns.Length; j++)
            {
                var column = columns[j];
                Value actualValue;
                if (allArrays)
                {
                    actualValue = ((VList)ret).Items[j];
                }
                else
                {
                    var rec = (VMap)ret;
                    if (!rec.Entries.TryGetValue(column, out var v))
                    {
                        continue;
                    }

                    actualValue = v;
                }

                var expected = j < row.Cells.Length ? row.Cells[j] : string.Empty;
                var actual = RenderCellValue(actualValue);
                var span = j < row.CellSpans.Length ? row.CellSpans[j] : row.Span;
                if (actual != expected)
                {
                    diffs.Add(CellMismatch.OfText(column, span, expected, actual));
                }
            }
        }

        return diffs.ToImmutable();
    }

    // JS String(number): an integral double prints without a fraction.
    internal static string JsNumber(double d) =>
        double.IsFinite(d) && d == Math.Truncate(d)
            ? ((long)d).ToString(CultureInfo.InvariantCulture)
            : d.ToString("R", CultureInfo.InvariantCulture);

    // Best-effort compact JSON for a composite actual (never exercised by conformance).
    private static string CompactJson(Value value)
    {
        var sb = new StringBuilder();
        WriteCompact(sb, value);
        return sb.ToString();
    }

    private static void WriteCompact(StringBuilder sb, Value value)
    {
        switch (value)
        {
            case VNull:
                sb.Append("null");
                break;
            case VBool b:
                sb.Append(b.Bool ? "true" : "false");
                break;
            case VInt i:
                sb.Append(i.Int.ToString(CultureInfo.InvariantCulture));
                break;
            case VFloat f:
                sb.Append(JsNumber(f.Float));
                break;
            case VString s:
                sb.Append('"').Append(s.Str.Replace("\\", "\\\\").Replace("\"", "\\\"")).Append('"');
                break;
            case VList l:
                sb.Append('[');
                for (int i = 0; i < l.Items.Length; i++)
                {
                    if (i > 0)
                    {
                        sb.Append(',');
                    }

                    WriteCompact(sb, l.Items[i]);
                }

                sb.Append(']');
                break;
            case VMap m:
                sb.Append('{');
                bool first = true;
                foreach (var (key, v) in m.Entries)
                {
                    if (!first)
                    {
                        sb.Append(',');
                    }

                    first = false;
                    sb.Append('"').Append(key).Append("\":");
                    WriteCompact(sb, v);
                }

                sb.Append('}');
                break;
            default:
                // An opaque value or an image: nothing to write but what it is.
                sb.Append('<').Append(value.TypeName).Append('>');
                break;
        }
    }
}
