using System.Collections.Concurrent;
using System.Runtime.CompilerServices;
using Varar.Core;

namespace Varar.Runner;

/// <summary>
/// The shell side of the executor's state ports (ADR 0021): creates each step file's state through
/// its factory, handing it a fresh <see cref="RunContext"/>, and releases it when the example ends
/// through .NET's own disposal protocol. Release is a side effect, so it lives here, not in the core.
/// </summary>
public static class StateContexts
{
    /// <summary>
    /// States from the factories the step classes declared with <c>Steps.State</c>. Each factory's
    /// run context carries <paramref name="group"/>, the group picked for the run (ADR 0020).
    /// </summary>
    public static ExampleContexts Of(Registry registry, string? group = null) =>
        Of(
            (file, run) => registry.ContextFactories.TryGetValue(file, out var factory) ? factory(run) : Value.Null,
            group);

    /// <summary>
    /// States from <paramref name="factory"/>, given the step file and its run context. On release
    /// the run context's <see cref="RunContext.Failure"/> is set first, then the last state is
    /// disposed. Every run context carries <paramref name="group"/> (ADR 0020).
    /// </summary>
    public static ExampleContexts Of(Func<string, RunContext, Value> factory, string? group = null)
    {
        // One run context per (example run, step file). Keyed weakly by the example's scope, so a
        // finished example's contexts go with it.
        var runs = new ConditionalWeakTable<ExampleScope, ConcurrentDictionary<string, RunContext>>();
        return new ExampleContexts(
            (file, scope) =>
            {
                var run = new RunContext { Group = group };
                runs.GetOrCreateValue(scope)[file] = run;
                return factory(file, run);
            },
            (file, state, failure, scope) =>
            {
                if (runs.TryGetValue(scope, out var byFile) && byFile.TryGetValue(file, out var run))
                {
                    run.Failure = failure;
                }

                return Release(state);
            });
    }

    /// <summary>
    /// Disposes <paramref name="state"/> if its type is disposable — <see cref="IAsyncDisposable"/>
    /// first, awaited, then <see cref="IDisposable"/> — and returns what that raised. A Dispose that
    /// releases several things reports them all by throwing an <see cref="AggregateException"/>;
    /// each of its errors is reported on its own. A state that is not disposable (a map, or null
    /// when the factory threw) has nothing to release.
    /// </summary>
    public static IReadOnlyList<Exception> Release(Value? state)
    {
        try
        {
            switch (state)
            {
                case IAsyncDisposable asyncDisposable:
                    asyncDisposable.DisposeAsync().AsTask().GetAwaiter().GetResult();
                    break;
                case IDisposable disposable:
                    disposable.Dispose();
                    break;
            }

            return [];
        }
        catch (AggregateException errors)
        {
            return errors.Flatten().InnerExceptions;
        }
        catch (Exception error)
        {
            return [error];
        }
    }
}
