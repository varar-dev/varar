// C# sibling of nothing.steps.ts (bundle 27-stimulus-returns-nothing).
//
// The second stimulus returns null — C#'s "nothing". The state it was handed
// must carry on to the sensor untouched, so "a" reads back 1 (#171).
using Varar;
using Varar.Core;

namespace Varar.Corpus.B27;

public static class NothingSteps
{
    public static void Register(Steps s)
    {
        s.Stimulus("I set a to 1", state => Value.Map([new("a", Value.Of(1))]));

        s.Stimulus("I change nothing", state => null);

        s.Sensor("Then a is {int}", (state, a) => Value.Of(FieldOf(state, "a")));
    }

    public static Value State() => Value.Map([new("a", Value.Of(0))]);

    private static long FieldOf(Value state, string name) =>
        state is VMap m && m.Entries.TryGetValue(name, out var v) && v is VInt i ? i.Int : 0;
}
