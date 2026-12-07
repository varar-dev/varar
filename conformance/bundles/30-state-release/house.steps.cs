// C# sibling of house.steps.ts (bundle 30-state-release).
//
// C# releases a state the type's own way (ADR 0021): the state is a record deriving from Value that
// implements IDisposable, and Varar disposes the LAST state — the one the last stimulus returned —
// when the example ends. A state that wants to see what failed the example keeps the run context
// its factory was given, and reads Failure while disposing.
using Varar;
using Varar.Core;

namespace Varar.Corpus.B30;

public static class HouseSteps
{
    public static void Register(Steps s)
    {
        // Every acquire and release, in order, for the last example to read. Local to this
        // registration on purpose: it must outlive the examples it records.
        var log = new List<string>();
        var houses = 0;
        var collapseNext = false;

        s.State(run =>
        {
            var number = ++houses;
            var door = new Opening(log, number, "door", run);
            if (collapseNext)
            {
                collapseNext = false;
                // A factory that throws has no state for Varar to dispose: it releases what it
                // acquired itself, and what it saw is the error it is about to throw.
                var fellDown = new InvalidOperationException($"house {number} fell down");
                door.Release(fellDown);
                throw fellDown;
            }

            var window = new Opening(log, number, "window", run);
            return new House(door, window, Painted: false);
        });

        s.Stimulus("I build a house", _ => null);

        s.Stimulus("I build a house with a jammed door", house =>
        {
            ((House)house).Door.Jammed = true;
            return null;
        });

        s.Stimulus("I build a house with a jammed door and a jammed window", house =>
        {
            ((House)house).Door.Jammed = true;
            ((House)house).Window.Jammed = true;
            return null;
        });

        // Replaces the state with a new value holding the same openings.
        s.Stimulus("I paint the house", house => (House)house with { Painted = true });

        s.Stimulus("The next house falls down while it is built", _ =>
        {
            collapseNext = true;
            return null;
        });

        s.Stimulus("The roof falls in", _ => throw new InvalidOperationException("the roof fell in"));

        s.Sensor("The house has {int} openings", (house, n) =>
            Value.Of(new[] { ((House)house).Door, ((House)house).Window }.Length));

        s.Sensor("The log reads:", (_, text) => Value.Of(string.Join("\n", log) + "\n"));
    }

    // The house is its own state type, so it can be disposable. Disposing it releases the window,
    // then the door — every one of them, even when one jams, reporting all that jammed.
    private sealed record House(Opening Door, Opening Window, bool Painted) : Value, IDisposable
    {
        public void Dispose()
        {
            var errors = new List<Exception>();
            foreach (var opening in new[] { Window, Door })
            {
                try
                {
                    opening.Dispose();
                }
                catch (Exception e)
                {
                    errors.Add(e);
                }
            }

            if (errors.Count > 0)
            {
                throw new AggregateException(errors);
            }
        }
    }

    // A door or a window. A jammed one is still logged as released, then throws.
    private sealed class Opening : IDisposable
    {
        private readonly List<string> _log;
        private readonly int _house;
        private readonly string _name;
        private readonly RunContext _run;

        public Opening(List<string> log, int house, string name, RunContext run)
        {
            _log = log;
            _house = house;
            _name = name;
            _run = run;
            _log.Add($"house {house}: acquire {name}");
        }

        public bool Jammed { get; set; }

        public void Dispose() => Release(_run.Failure);

        public void Release(Exception? seen)
        {
            _log.Add($"house {_house}: release {_name}" + (seen is null ? string.Empty : $", seeing: {seen.Message}"));
            if (Jammed)
            {
                throw new InvalidOperationException($"the {_name} jammed");
            }
        }
    }
}
