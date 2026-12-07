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
    }

    // This class's own state, separate from FlightsSteps' (state is per step file).
    public static Value State() => Value.Null;
}
