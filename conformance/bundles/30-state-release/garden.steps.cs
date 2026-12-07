// C# sibling of garden.steps.ts (bundle 30-state-release).
//
// A second step file, created after the house in its example, so released before it. Its gate
// jams, and the order of the example's release failures shows which was released first.
using Varar;
using Varar.Core;

namespace Varar.Corpus.B30;

public static class GardenSteps
{
    public static void Register(Steps s)
    {
        s.State(() => new Garden(new Gate()));

        s.Stimulus("I plant a garden with a jammed gate", garden =>
        {
            ((Garden)garden).Gate.Jammed = true;
            return null;
        });
    }

    private sealed record Garden(Gate Gate) : Value, IDisposable
    {
        public void Dispose() => Gate.Dispose();
    }

    private sealed class Gate : IDisposable
    {
        public bool Jammed { get; set; }

        public void Dispose()
        {
            if (Jammed)
            {
                throw new InvalidOperationException("the gate jammed");
            }
        }
    }
}
