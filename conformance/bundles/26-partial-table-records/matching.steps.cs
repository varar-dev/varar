// C# sibling of matching.steps.ts (bundle 26-partial-table-records).
using Varar;
using Varar.Core;

namespace Varar.Corpus.B26;

public static class MatchingSteps
{
    public static void Register(Steps s)
    {
        // A whole-table check that returns records with only the column it computes (#114): the
        // inputs and the "why" column are for people, and are not checked.
        s.Sensor("Each pair below is judged on its days alone:", (state, rows) =>
            Value.List(DataRows(rows).Select(cells =>
                Value.Map([new("verdict", Value.Of(Verdict(CellAt(cells, 0), CellAt(cells, 1))))]))));

        // A misspelt key names no column, so it is a shape error rather than a row that silently
        // checks nothing.
        s.Sensor("Each pair below is judged with a typo:", (state, rows) =>
            Value.List(DataRows(rows).Select(_ => Value.Map([new("verdcit", Value.Of("high"))]))));
    }

    public static Value State() => Value.Map([]);

    // How far apart the two days are decides the verdict: the same day is high, up to two days
    // medium, three days low, and beyond that no match.
    private static string Verdict(string paid, string posted)
    {
        long days = Math.Abs(long.Parse(posted) - long.Parse(paid));
        return days switch
        {
            0 => "high",
            <= 2 => "medium",
            3 => "low",
            _ => "no match",
        };
    }

    // A whole-table slot arrives as rows-of-cells; skip the header row.
    private static IEnumerable<Value> DataRows(Value rows) =>
        rows is VList list ? list.Items.Skip(1) : [];

    private static string CellAt(Value row, int index) =>
        row is VList cells && index < cells.Items.Length && cells.Items[index] is VString s ? s.Str : string.Empty;
}
