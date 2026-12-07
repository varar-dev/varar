using System;
using System.Collections.Generic;
using System.Linq;
using Varar.Core;
using Xunit;

namespace Varar.Core.Tests;

/// <summary>
/// Port of <c>execute-release.test.ts</c> (ADR 0021): the core calls the release port once per
/// created state, after the last step, whatever happened, step files last created first.
/// </summary>
public class ExecuteReleaseTests
{
    private sealed record Call(string File, Value? State, Exception? Failure);

    private static Registry Step(Registry r, string expression, string file, StepHandler handler) =>
        Registry.AddStep(r, new StepInput(expression, file, 1, handler, StepKind.Stimulus));

    private static Value Named(string file) => Value.Map([new("file", Value.Of(file))]);

    private static Value N(int n) => Value.Map([new("n", Value.Of(n))]);

    private static Exception? RunOne(string source, Registry registry, ExampleContexts contexts)
    {
        var plan = Plan.Run(Parse.Run("x.md", source), registry, Reference_.EmptyWorkspace());
        return Execute.RunExample(plan, plan.Examples[0], contexts, []);
    }

    private static (List<Call> Calls, ReleaseContext Release) Recorder(
        IReadOnlyDictionary<string, Exception>? errors = null)
    {
        var calls = new List<Call>();
        ReleaseContext release = (file, state, failure, _) =>
        {
            calls.Add(new Call(file, state, failure));
            return errors is not null && errors.TryGetValue(file, out var e) ? [e] : [];
        };
        return (calls, release);
    }

    [Fact]
    public void APassingExampleReleasesEachCreatedStateLastCreatedFirstWithNoFailure()
    {
        var r = Step(Registry.Create(), "a", "a.cs", (_, _) => null);
        r = Step(r, "b", "b.cs", (_, _) => null);
        var (calls, release) = Recorder();

        var err = RunOne("# X\n\na. b.\n", r, new ExampleContexts((file, _) => Named(file), release));

        Assert.Null(err);
        Assert.Equal([new Call("b.cs", Named("b.cs"), null), new Call("a.cs", Named("a.cs"), null)], calls);
    }

    [Fact]
    public void AStepFileWhoseStepsDidNotRunIsNeverCreatedSoNeverReleased()
    {
        var r = Step(Registry.Create(), "a", "a.cs", (_, _) => throw new InvalidOperationException("boom"));
        r = Step(r, "b", "b.cs", (_, _) => null);
        var (calls, release) = Recorder();

        RunOne("# X\n\na. b.\n", r, new ExampleContexts((_, _) => Value.Null, release));

        Assert.Equal(["a.cs"], calls.Select(c => c.File));
    }

    [Fact]
    public void ReleaseSeesTheFailureAndReceivesTheStateTheLastStimulusReturned()
    {
        var r = Step(Registry.Create(), "replace", "a.cs", (_, _) => N(2));
        r = Step(r, "fail", "a.cs", (_, _) => throw new InvalidOperationException("boom"));
        var (calls, release) = Recorder();

        var err = RunOne("# X\n\nreplace. fail.\n", r, new ExampleContexts((_, _) => N(1), release));

        Assert.Equal("boom", err!.Message);
        Assert.Equal([new Call("a.cs", N(2), err)], calls);
    }

    [Fact]
    public void AFactoryThatThrowsFailsItsStepAndItsStepFileIsStillReleased()
    {
        var r = Step(Registry.Create(), "a", "a.cs", (_, _) => null);
        var (calls, release) = Recorder();

        var err = RunOne(
            "# X\n\na.\n",
            r,
            new ExampleContexts((_, _) => throw new InvalidOperationException("factory failed"), release));

        Assert.Equal("factory failed", err!.Message);
        // The failure points at the step that needed the state.
        Assert.NotNull(FailureAnchor.Attached(err));
        Assert.Equal([new Call("a.cs", null, err)], calls);
    }

    [Fact]
    public void AnExampleWhoseExpectedFailureHappenedPassedSoReleaseSeesNoFailure()
    {
        var r = Step(Registry.Create(), "fail", "a.cs", (_, _) => throw new InvalidOperationException("boom"));
        var (calls, release) = Recorder();

        var err = RunOne(
            "# X\n\nfail.\n\n```error\nboom\n```\n",
            r,
            new ExampleContexts((_, _) => Value.Null, release));

        Assert.Null(err);
        Assert.Equal([new Call("a.cs", Value.Null, null)], calls);
    }

    [Fact]
    public void AReleaseErrorFailsAPassingExampleWithAReleaseErrorHoldingEveryError()
    {
        var r = Step(Registry.Create(), "a", "a.cs", (_, _) => null);
        r = Step(r, "b", "b.cs", (_, _) => null);
        var a = new InvalidOperationException("a jammed");
        var b = new InvalidOperationException("b jammed");
        var (_, release) = Recorder(new Dictionary<string, Exception> { ["a.cs"] = a, ["b.cs"] = b });

        var err = RunOne("# X\n\na. b.\n", r, new ExampleContexts((_, _) => Value.Null, release));

        var releaseError = Assert.IsType<ReleaseError>(err);
        Assert.Equal([b, a], Releases.Read(err));
        Assert.Contains("b jammed", releaseError.Message);
        Assert.Contains("a jammed", releaseError.Message);
        // Reported with no step failure: only releaseFailures in the run result.
        var (failure, released) = Failures.ToExampleFailures(err!, "x.md", 3);
        Assert.Null(failure);
        Assert.Equal(["b jammed", "a jammed"], released.Select(f => f.Message));
        Assert.All(released, f => Assert.Equal(3, f.Line));
    }

    [Fact]
    public void AReleaseErrorRidesBesideAFailedExamplesOwnFailureNeverReplacingIt()
    {
        var r = Step(Registry.Create(), "fail", "a.cs", (_, _) => throw new InvalidOperationException("boom"));
        var jam = new InvalidOperationException("jammed");

        var err = RunOne(
            "# X\n\nfail.\n",
            r,
            new ExampleContexts((_, _) => Value.Null, (_, _, _, _) => throw jam));

        Assert.Equal("boom", err!.Message);
        Assert.Equal([jam], Releases.Read(err));
        var (failure, released) = Failures.ToExampleFailures(err, "x.md", 3);
        Assert.Equal("boom", failure!.Message);
        Assert.Equal("jammed", Assert.Single(released).Message);

        // An adapter reports both, the example's own failure first.
        var reported = Assert.IsType<AggregateException>(Releases.Reported(err));
        Assert.Equal([err, jam], reported.InnerExceptions);
    }

    [Fact]
    public void AnAuthorsOwnStateTypeIsANextStateAndTheOneReleased()
    {
        var r = Step(Registry.Create(), "replace", "a.cs", (_, _) => new Custom(2));
        var (calls, release) = Recorder();

        var err = RunOne("# X\n\nreplace.\n", r, new ExampleContexts((_, _) => new Custom(1), release));

        Assert.Null(err);
        Assert.Equal([new Call("a.cs", new Custom(2), null)], calls);
    }

    private sealed record Custom(int N) : Value;
}
