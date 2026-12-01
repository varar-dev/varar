using System.Diagnostics;
using System.Text;
using Varar.Core;
using Xunit;

namespace Varar.Core.Tests;

// Process CPU time counts every thread, so this runs on its own, after the parallel test classes.
[CollectionDefinition(nameof(ScalingTests), DisableParallelization = true)]
public sealed class ScalingCollection;

// Parsing and planning an oath must cost time proportional to its length. Taking each span by
// walking the source from its first character made both quadratic, and nothing noticed until a
// 107-oath suite spent four minutes loading (varar-dev/varar#130). Translated from
// typescript/packages/core/tests/scaling.test.ts.
//
// The check never reads a number of milliseconds. It gives the same amount of text to both sides —
// one long oath, and the same number of lines as many short ones — and compares the CPU time each
// takes. Linear work costs the two about the same; quadratic work costs the long oath Copies times
// more. Both sides run for about as long and allocate about as much, and they are measured in turns,
// so a busy machine, the garbage collector and the scheduler weigh on both alike; CPU time leaves
// out the time spent waiting for a core. The bound sits between 1× and Copies× with a factor of three
// or more to spare on either side.
[Collection(nameof(ScalingTests))]
public class ScalingTests
{
    private const int Short = 250;
    private const int Copies = 16;
    private const int Bound = 5;
    private const int Rounds = 5;

    private static string Oath(int lines)
    {
        var o = new StringBuilder("# Rules\n\n");
        for (int i = 0; i < lines; i++)
        {
            if (i % 20 == 0)
            {
                o.Append($"\n## Rule {i}\n\n");
            }

            if (i % 4 == 3)
            {
                o.Append($"\n| role | page | ok |\n|---|---|---|\n| r{i} | p{i} | yes |\n\n");
            }
            else
            {
                // Astral characters are two UTF-16 units each; spans must count them as such.
                o.Append($"- A user with role r{i} opens the page p{i}. Then the title is visible 😀.\n");
            }
        }

        return o.ToString();
    }

    private static double CpuMs(Action work)
    {
        var start = Process.GetCurrentProcess().TotalProcessorTime;
        work();
        return (Process.GetCurrentProcess().TotalProcessorTime - start).TotalMilliseconds;
    }

    // No timeout: waiting for a core is not what is measured, and on a saturated machine a few
    // hundred milliseconds of CPU can take minutes of wall time to be granted.
    [Fact]
    public void ParsingAndPlanningAnOathIsLinearInItsLength()
    {
        var steps = Registry.Create();
        steps = Registry.AddStep(steps, new StepInput("a user with role {word} opens the page {word}", "steps.cs", 1, (_, _) => null));
        steps = Registry.AddStep(steps, new StepInput("the title is visible 😀", "steps.cs", 2, (_, _) => null));

        var shortOath = Oath(Short);
        var longOath = Oath(Short * Copies);
        void Run(string source)
        {
            var planned = Plan.Run(Parse.Run("rules.md", source), steps, Reference_.EmptyWorkspace());

            // Guard the test itself: the oath must be matching steps, not skipping them.
            Assert.NotEmpty(planned.Examples);
        }

        void ManyShort()
        {
            for (int i = 0; i < Copies; i++)
            {
                Run(shortOath);
            }
        }

        void OneLong() => Run(longOath);

        // Warm up the JIT on both before measuring either.
        ManyShort();
        OneLong();
        double shortMs = double.PositiveInfinity;
        double longMs = double.PositiveInfinity;
        for (int round = 0; round < Rounds; round++)
        {
            shortMs = Math.Min(shortMs, CpuMs(ManyShort));
            longMs = Math.Min(longMs, CpuMs(OneLong));
        }

        Assert.True(
            longMs / shortMs < Bound,
            $"{Copies} oaths of {Short} lines: {shortMs}ms CPU; one of {Short * Copies}: {longMs}ms CPU");
    }
}
