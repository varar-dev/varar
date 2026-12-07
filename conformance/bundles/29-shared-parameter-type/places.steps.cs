// C# sibling of places.steps.ts (bundle 29-shared-parameter-type).
using Varar;
using Varar.Core;

namespace Varar.Corpus.B29;

public static class PlacesSteps
{
    public static void Register(Steps s)
    {
        // Declares {airport} once, for every step class: IATA code, lowercased by parse.
        // FlightsSteps asserts the lowercasing (the .md says "osl"), so the parse function declared
        // HERE must run for a step THERE.
        s.Param("airport", "[A-Z]{3}", g => Value.Of(g[0]!.ToLowerInvariant()));

        s.Stimulus("I check in at {airport}", (state, checkedInAt) => Value.Map([new("checkedInAt", checkedInAt)]));

        // Runs after FlightsSteps has written its own state. Each step class has its own state, so
        // this one still holds the check-in; a harness that shared one state between step classes
        // would have lost it, and this sensor fails.
        s.Sensor("I checked in at {airport}", (state, expected) => Value.Of(CheckedInAtOf(state)));
    }

    // This class's own state, separate from FlightsSteps' (state is per step file).
    public static Value State() => Value.Null;

    private static string CheckedInAtOf(Value state) =>
        state is VMap m && m.Entries.TryGetValue("checkedInAt", out var v) && v is VString s ? s.Str : string.Empty;
}
