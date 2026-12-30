// C# sibling of replacement.steps.ts (bundle 39-replacement).
// Every sensor returns the WRONG value on purpose. The golden pins each mismatched cell's
// `replacement` (ADR 0024): the exact text that would make the cell pass, or its absence when the
// core cannot write one.
using Varar;
using Varar.Core;

namespace Varar.Corpus.B39;

public static class ReplacementSteps
{
    public static void Register(Steps s)
    {
        // {mark} has no format, so its text is only a rendering.
        s.Param("mark", @"[A-Z]\d", g => Value.Of(g[0]!));

        s.Sensor("The shelf holds {int} books", (state, expected) => Value.Of(6));

        s.Sensor("The title is {string}", (state, expected) => Value.Of("Dune's end"));
        s.Sensor("The author is {string}", (state, expected) => Value.Of("the \"other\" Herbert"));
        s.Sensor("The motto is {string}", (state, expected) => Value.Of("\"Fear\" isn't it"));

        s.Sensor("Books of the genre {word} are here", (state, expected) => Value.Of("science"));

        s.Sensor("The shelf mark is {mark}", (state, expected) => Value.Of("B2"));

        s.Sensor("The blurb reads:", (state, blurb) => Value.Of("A girl and a sea.\n"));
        s.Sensor("The dedication reads:", (state, dedication) => Value.Of("For the planners."));

        // The first row's note would end the cell; the second row's is fine.
        s.Sensor("The catalogue lists:", (state, rows) => Value.List([
            Value.List([Value.Of("Dune"), Value.Of("first | of six")]),
            Value.List([Value.Of("Emma"), Value.Of("a classic")]),
        ]));
    }

    public static Value State() => Value.Null;
}
