// C# sibling of halves.steps.ts (bundle 30-float-parameter).
// The built-in {float}: a whole number, a negative fraction and an exponent all match it.
using Varar;
using Varar.Core;

namespace Varar.Corpus.B30;

public static class HalvesSteps
{
    public static void Register(Steps s)
    {
        s.Sensor("Half of {float} is {float}.", (state, x, half) =>
        {
            var value = ((VFloat)x).Float;
            return Value.List([Value.Of(value), Value.Of(value / 2)]);
        });
    }

    public static Value State() => Value.Null;
}
