using Varar.Core;
using Varar.Runner;
using Xunit;

namespace Varar.Tests;

/// <summary>
/// The author mechanism of ADR 0021 in C# — port of <c>run-context.test.ts</c>. A state releases
/// what it acquired the type's own way (IAsyncDisposable / IDisposable), the factory receives the
/// example's run context, and the shell sets <see cref="RunContext.Failure"/> before disposing.
/// </summary>
public class RunContextTests
{
    private static Registry Registered(Action<Steps> register)
    {
        var s = new Steps();
        register(s);
        return s.ToRegistry();
    }

    private static string File(Registry r) => Assert.Single(r.ContextFactories).Key;

    [Fact]
    public void TheFactoryReceivesTheRunContextAndTheLastStateIsDisposed()
    {
        var log = new List<string>();
        var r = Registered(s => s.State(run => new Resource("first", log, run)));
        var contexts = StateContexts.Of(r);
        var scope = new ExampleScope();

        var state = contexts.Create(File(r), scope);
        Assert.Empty(log);
        // A stimulus replaced it: the one released is the last.
        var errors = contexts.Release!(File(r), ((Resource)state) with { Name = "last" }, null, scope);

        Assert.Empty(errors!);
        Assert.Equal(["dispose last, seeing nothing"], log);
    }

    [Fact]
    public void FailureIsNullUntilReleaseThenSetBeforeTheStateIsDisposed()
    {
        var log = new List<string>();
        RunContext? seen = null;
        var r = Registered(s => s.State(run =>
        {
            seen = run;
            return new Resource("r", log, run);
        }));
        var contexts = StateContexts.Of(r);
        var scope = new ExampleScope();
        var state = contexts.Create(File(r), scope);
        Assert.Null(seen!.Failure);

        contexts.Release!(File(r), state, new InvalidOperationException("boom"), scope);

        Assert.Equal(["dispose r, seeing boom"], log);
        Assert.Equal("boom", seen.Failure!.Message);
    }

    [Fact]
    public void AsyncDisposalIsPreferredAndAwaited()
    {
        var log = new List<string>();

        var errors = StateContexts.Release(new Both(log));

        Assert.Empty(errors);
        Assert.Equal(["disposed async"], log);
    }

    [Fact]
    public void EveryErrorADisposeAggregatesIsReportedOnItsOwn()
    {
        var a = new InvalidOperationException("a jammed");
        var b = new InvalidOperationException("b jammed");

        Assert.Equal([a, b], StateContexts.Release(new Throws(new AggregateException(a, b))));
        Assert.Equal([a], StateContexts.Release(new Throws(a)));
    }

    [Fact]
    public void AStateThatIsNotDisposableOrWasNeverMadeHasNothingToRelease()
    {
        Assert.Empty(StateContexts.Release(Value.Map([])));
        Assert.Empty(StateContexts.Release(null));
    }

    [Fact]
    public void TheZeroArgumentFactoryStillWorks()
    {
        var r = Registered(s => s.State(() => Value.Of(1)));

        Assert.Equal(Value.Of(1), StateContexts.Of(r).Create(File(r), new ExampleScope()));
    }

    [Fact]
    public void TheRunContextIsReadOnlyToAuthors()
    {
        var setter = typeof(RunContext).GetProperty(nameof(RunContext.Failure))!.SetMethod;
        Assert.False(setter is { IsPublic: true });
        var groupSetter = typeof(RunContext).GetProperty(nameof(RunContext.Group))!.SetMethod;
        Assert.False(groupSetter is { IsPublic: true });
    }

    [Fact]
    public void TheFactoryReceivesTheGroupPickedForTheRunOrNullWhenNone()
    {
        // ADR 0020: one switch drives both which examples run and which driver the state is
        // assembled from.
        var r = Registered(s => s.State(run => Value.Of(run.Group ?? "direct")));

        Assert.Equal(Value.Of("browser"), StateContexts.Of(r, "browser").Create(File(r), new ExampleScope()));
        Assert.Equal(Value.Of("direct"), StateContexts.Of(r).Create(File(r), new ExampleScope()));
    }

    private sealed record Resource(string Name, List<string> Log, RunContext Run) : Value, IDisposable
    {
        public void Dispose() => Log.Add($"dispose {Name}, seeing {Run.Failure?.Message ?? "nothing"}");
    }

    private sealed record Both(List<string> Log) : Value, IDisposable, IAsyncDisposable
    {
        public void Dispose() => Log.Add("disposed sync");

        public async ValueTask DisposeAsync()
        {
            await Task.Yield();
            Log.Add("disposed async");
        }
    }

    private sealed record Throws(Exception Error) : Value, IDisposable
    {
        public void Dispose() => throw Error;
    }
}
