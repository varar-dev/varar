// C# sibling of flights.steps.ts (bundle 29-shared-parameter-type).
using Varar;
using Varar.Core;

namespace Varar.Corpus.B29;

public static class FlightsSteps
{
    public static void Register(Steps s)
    {
        // Uses {airport}, which PlacesSteps declares. Parameter types live in one registry for the
        // whole project, so the name resolves here — and this class registers FIRST (bundles
        // register their step files in name order), so the bundle also pins that a type may be
        // declared after the steps that use it.
        s.Stimulus("I fly to {airport}", (state, dest) => Value.Map([new("dest", dest)]));

        // The trailing "." is matched literally, so {word} captures just the code.
        s.Sensor("The destination code is {word}.", (state, expected) => Value.Of(DestOf(state)));
    }

    public static Value State() => Value.Null;

    private static string DestOf(Value state) =>
        state is VMap m && m.Entries.TryGetValue("dest", out var v) && v is VString s ? s.Str : string.Empty;
}
