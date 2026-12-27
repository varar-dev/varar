// C# sibling of total.steps.ts (bundle 36-example-without-sensor).
using Varar;
using Varar.Core;

namespace Varar.Corpus.B36;

public static class TotalSteps
{
    public static void Register(Steps s)
    {
        s.Stimulus("I add {int}", (state, n) =>
        {
            var amount = AsLong(n);
            if (amount >= 1000)
            {
                throw new HandlerException($"{amount} is too much");
            }

            return Value.Map([new("total", Value.Of(TotalOf(state) + amount))]);
        });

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
