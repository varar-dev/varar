// C# sibling of coach.steps.ts (bundle 35-soft-line-breaks).
using Varar;
using Varar.Core;

namespace Varar.Corpus.B35;

public static class CoachSteps
{
    // A soft line break reads as a space: these steps match across wrapped lines,
    // and a {string} that wraps captures its words joined by one space.
    public static void Register(Steps s)
    {
        s.Stimulus(
            "agent joins with the agent link as {string}",
            (state, coach) => Value.Map([new("coach", coach)]));

        s.Sensor("the coach is {string}", (state, coach) => Value.Of(CoachOf(state)));
    }

    public static Value State() => Value.Map([new("coach", Value.Of(string.Empty))]);

    private static string CoachOf(Value state) =>
        state is VMap m && m.Entries.TryGetValue("coach", out var v) && v is VString s ? s.Str : string.Empty;
}
