// C# sibling of number.steps.ts (bundle 28-stimulus-returns-non-state).
//
// A stimulus returns the complete next state (a map Value), or null. A number
// is neither, and must fail the step with ReturnShapeError rather than become
// the state the next step reads (#172).
using Varar;
using Varar.Core;

namespace Varar.Corpus.B28;

public static class NumberSteps
{
    public static void Register(Steps s)
    {
        s.Stimulus("I return the number 42 as the state", state => Value.Of(42));
    }

    public static Value State() => Value.Map([new("a", Value.Of(0))]);
}
