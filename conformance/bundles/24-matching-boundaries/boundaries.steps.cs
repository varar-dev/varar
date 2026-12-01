// C# sibling of boundaries.steps.ts / .rs (bundle 24-matching-boundaries).
using Varar;
using Varar.Core;

namespace Varar.Corpus.B24;

public static class BoundariesSteps
{
    public static void Register(Steps s)
    {
        // `kg` is glued to the parameter: in a sentence it is part of the word `5kg`.
        s.Stimulus("it weighs {int}kg", (state, n) => null);

        // `(s)` may be absent, so the sentence's word is `cucumber` or `cucumbers`.
        s.Stimulus("I have {int} cucumber(s) in my belly", (state, n) => null);

        // Only one of `red` and `green` is ever in the sentence.
        s.Stimulus("the light is red/green", state => null);

        // Matches inside `blog in`: an expression is not anchored to word boundaries.
        s.Stimulus("log in", state => null);

        s.Stimulus("the café serves {int} crêpes today", (state, n) => null);

        // No word at all to recognise it by.
        s.Stimulus("{int}%", (state, n) => null);
    }

    public static Value State() => Value.Null;
}
