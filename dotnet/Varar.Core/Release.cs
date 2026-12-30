using System.Collections.Immutable;
using System.Runtime.CompilerServices;

namespace Varar.Core;

/// <summary>
/// What a state factory receives: the run context of one example, for one step file (ADR 0021).
/// <para>
/// C# releases an example's state through the language's own protocol: when the state's type
/// implements <see cref="IAsyncDisposable"/> or <see cref="IDisposable"/>, Varar disposes the last
/// state (the one the last stimulus returned) when the example ends, whatever happened. A state
/// that wants to know how the example went keeps this context and reads <see cref="Failure"/> in
/// its <c>Dispose</c>/<c>DisposeAsync</c>.
/// </para>
/// </summary>
public sealed class RunContext
{
    /// <summary>
    /// What failed the example — the thrown exception, or the mismatch error for a sensor. Null
    /// while the example runs and when it passed; set before any release runs, so a release can
    /// capture evidence (a screenshot, a server log). Read-only to authors: looking cannot change
    /// the verdict. Only the shell sets it.
    /// </summary>
    public Exception? Failure { get; internal set; }

    /// <summary>
    /// The group picked for this run with <c>VARAR_GROUP</c> (ADR 0020), or null when none was:
    /// every example runs. One switch can then drive both which examples run and which driver the
    /// state is assembled from. Only the shell sets it.
    /// </summary>
    public string? Group { get; internal init; }
}

/// <summary>Produces a fresh initial state for one step file, given the example's run context.</summary>
public delegate Value RunContextFactory(RunContext run);

/// <summary>
/// Identifies one run of one example to the context ports. Opaque: the core never reads it, and a
/// shell uses it only as a key, to tell one example's states from another's.
/// </summary>
public sealed class ExampleScope;

/// <summary>Creates the state of <paramref name="stepFile"/> for the example <paramref name="scope"/> runs.</summary>
public delegate Value CreateContext(string stepFile, ExampleScope scope);

/// <summary>
/// The counterpart of <see cref="CreateContext"/> (ADR 0021): release what the state of
/// <paramref name="stepFile"/> acquired. Called once per example for every step file whose factory
/// was called — also when that factory threw, with <paramref name="state"/> null — after the last
/// step, whatever happened, in reverse order of creation. <paramref name="failure"/> is what failed
/// the example (null when it passed), decided before any release runs. A release reports its
/// errors by returning them or by throwing; either way they are reported in addition to the
/// example's own failure, never instead of it.
/// </summary>
public delegate IReadOnlyList<Exception>? ReleaseContext(
    string stepFile,
    Value? state,
    Exception? failure,
    ExampleScope scope);

/// <summary>The executor's state ports: how an example's states are created and released.</summary>
public sealed record ExampleContexts(CreateContext Create, ReleaseContext? Release = null)
{
    /// <summary>States from <paramref name="create"/>, with nothing to release.</summary>
    public static ExampleContexts Of(Func<string, Value> create) => new((file, _) => create(file));
}

/// <summary>
/// Thrown (returned, by <see cref="Execute.RunExample(ExecutionPlan, PlannedExample, ExampleContexts, List{StepObservation}, Func{string, string})"/>)
/// when every step of an example passed but releasing its state failed. It has no step and no
/// source span. <see cref="Errors"/> holds every release error, in the order they were raised.
/// </summary>
public sealed class ReleaseError : Exception
{
    public ReleaseError(IReadOnlyList<Exception> errors)
        : base(MessageFor(errors))
    {
        Errors = [.. errors];
    }

    public ImmutableArray<Exception> Errors { get; }

    private static string MessageFor(IReadOnlyList<Exception> errors) =>
        errors.Count == 1
            ? $"releasing the example's state failed: {errors[0].Message}"
            : $"releasing the example's state failed {errors.Count} times:\n" +
              string.Join("\n", errors.Select(e => $"  - {e.Message}"));
}

/// <summary>
/// Errors raised while releasing an example's state (ADR 0021). A release error is reported in
/// addition to what happened in the example, never instead of it: when the example failed, its
/// failure is returned as before, carrying the release errors beside it; when it passed, a
/// <see cref="ReleaseError"/> holds them.
/// </summary>
public static class Releases
{
    // Beside the failure rather than in Exception.Data, which a few framework exceptions make
    // read-only: a release error must never be lost.
    private static readonly ConditionalWeakTable<Exception, Holder> Attached = new();

    internal static void Attach(Exception failure, IReadOnlyList<Exception> errors) =>
        Attached.AddOrUpdate(failure, new Holder([.. errors]));

    /// <summary>
    /// The release errors an example reported: those riding on its failure, or the ones a
    /// <see cref="ReleaseError"/> holds when the example itself passed. Empty when release raised
    /// nothing.
    /// </summary>
    public static ImmutableArray<Exception> Read(Exception? error) => error switch
    {
        null => [],
        ReleaseError r => r.Errors,
        _ => Attached.TryGetValue(error, out var held) ? held.Errors : [],
    };

    /// <summary>
    /// How an adapter reports an example's outcome as one exception: the failure itself, or, when
    /// releasing failed too, an <see cref="AggregateException"/> of the example's own failure first
    /// and then every release error.
    /// </summary>
    public static Exception Reported(Exception failure)
    {
        var released = Read(failure);
        return failure switch
        {
            ReleaseError r => new AggregateException(r.Message, r.Errors),
            _ when released.IsEmpty => failure,
            _ => new AggregateException(failure.Message, [failure, .. released]),
        };
    }

    private sealed record Holder(ImmutableArray<Exception> Errors);
}
