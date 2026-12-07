// C# sibling of total.steps.ts (bundle 32-tag-comments).
using Varar;
using Varar.Core;

namespace Varar.Corpus.B32;

public static class TotalSteps
{
    // Tags change what is selected, never what runs: these steps only add up.
    public static void Register(Steps s)
    {
        s.Stimulus(
            "I add {int}",
            (state, n) => Value.Map([new("total", Value.Of(TotalOf(state) + AsLong(n)))]));

        s.Sensor("The total is {int}", (state, n) => Value.Of(TotalOf(state)));

        s.Sensor("I add amount and expect total", (state, row) =>
        {
            var amount = CellOf(row, "amount");
            var total = TotalOf(state) + long.Parse(amount, System.Globalization.CultureInfo.InvariantCulture);
            return Value.Map([
                new("amount", Value.Of(amount)),
                new("total", Value.Of(total.ToString(System.Globalization.CultureInfo.InvariantCulture))),
            ]);
        });
    }

    public static Value State() => Value.Map([new("total", Value.Of(0))]);

    private static long TotalOf(Value state) =>
        state is VMap m && m.Entries.TryGetValue("total", out var v) && v is VInt i ? i.Int : 0;

    private static long AsLong(Value v) => v is VInt i ? i.Int : 0;

    private static string CellOf(Value row, string column) =>
        row is VMap m && m.Entries.TryGetValue(column, out var v) && v is VString s ? s.Str : string.Empty;
}
