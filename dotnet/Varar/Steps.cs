using System.Collections.Immutable;
using System.Runtime.CompilerServices;
using Varar.Core;

namespace Varar;

/// <summary>
/// The author facade over <see cref="Registry"/> — the C# analogue of the Rust <c>Steps</c>
/// builder and the JVM <c>StateBinder</c>. A step file exposes a
/// <c>static void Register(Steps s)</c> and folds its definitions into the injected builder (the
/// injected-Registrar model, ADR 0008 — no module-scope accumulator):
/// <code>
/// public static class CounterSteps
/// {
///     public static void Register(Steps s)
///     {
///         s.State(() => Value.Map([new("count", Value.Of(0))]));
///         s.Stimulus("I increment", state => Value.Map([new("count", Value.Of(state["count"].AsInt() + 1))]));
///         s.Sensor("The count is {int}", (state, n) => state["count"]);
///     }
/// }
/// </code>
/// <para>
/// State evolution is <b>full replacement</b>: a <see cref="Stimulus(string, Func{Value, Value}, string, int)"/>
/// returns the whole next state. Source file/line are captured at the call site via
/// <see cref="CallerFilePathAttribute"/> / <see cref="CallerLineNumberAttribute"/>, so authors
/// never pass them; the file's stem (e.g. <c>numerals.steps</c>) is the cross-port
/// <c>stepFile</c>. A handler fails by throwing.
/// </para>
/// <para>
/// Every step class in the project registers into the same builder, and nothing is compiled until
/// all of them have: a builder only <i>collects</i> definitions. So a parameter type declared with
/// <see cref="Param"/> in one class is usable by name (<c>{airport}</c>) in every other class,
/// whatever order the classes register in. Declaring one name twice, registering one expression
/// twice, or naming a type nobody declares fails when the registry is built.
/// </para>
/// </summary>
public sealed class Steps
{
    private ImmutableArray<ParameterTypeInput> _parameterTypes = [];
    private ImmutableArray<StepInput> _steps = [];
    private ImmutableArray<ComparatorRegistration> _comparators = [];
    private ImmutableDictionary<string, RunContextFactory> _contextFactories =
        ImmutableDictionary<string, RunContextFactory>.Empty;

    /// <summary>An empty builder, to hand to every step class in turn. Runner/test plumbing.</summary>
    internal Steps()
    {
    }

    /// <summary>
    /// The registry of everything collected so far, with each expression compiled against
    /// <b>all</b> the collected parameter types — call it once every step class has registered.
    /// Runner/test plumbing — authors never call this.
    /// </summary>
    internal Registry ToRegistry() => Registry.Build(_parameterTypes, _steps, _contextFactories, _comparators);

    /// <summary>Declares this step file's initial-state factory (a fresh state per example).</summary>
    public Steps State(ContextFactory factory, [CallerFilePath] string file = "") =>
        State(_ => factory(), file);

    /// <summary>
    /// Declares this step file's initial-state factory, which receives the example's
    /// <see cref="RunContext"/> (ADR 0021). A state that acquires something — a server, a browser
    /// page, a connection — releases it the language's own way: make the state type (a record
    /// deriving from <see cref="Value"/>) implement <see cref="IAsyncDisposable"/> or
    /// <see cref="IDisposable"/>, and Varar disposes the last state when the example ends, after a
    /// pass or a failure (<c>DisposeAsync</c> when it has both). To see what failed the example,
    /// keep <paramref name="factory"/>'s context and read <see cref="RunContext.Failure"/> while
    /// disposing. A factory that throws has no state to dispose: it releases what it acquired
    /// itself. A Dispose that releases several things reports every error it raised by throwing an
    /// <see cref="AggregateException"/> of them.
    /// <code>
    /// sealed record Browser(Page Page, RunContext Run) : Value, IAsyncDisposable
    /// {
    ///     public async ValueTask DisposeAsync()
    ///     {
    ///         if (Run.Failure is not null) await Page.ScreenshotAsync("failure.png");
    ///         await Page.CloseAsync();
    ///     }
    /// }
    ///
    /// s.State(run => new Browser(OpenPage(), run));
    /// </code>
    /// </summary>
    public Steps State(RunContextFactory factory, [CallerFilePath] string file = "")
    {
        _contextFactories = _contextFactories.SetItem(file, factory);
        return this;
    }

    // ─── Stimulus: drives the software; returns the whole next state (null = no change). ───

    public Steps Stimulus(
        string expression,
        Func<Value, Value?> handler,
        [CallerFilePath] string file = "",
        [CallerLineNumber] int line = 0) =>
        Add(StepKind.Stimulus, expression, (state, _) => handler(state), file, line);

    public Steps Stimulus(
        string expression,
        Func<Value, Value, Value?> handler,
        [CallerFilePath] string file = "",
        [CallerLineNumber] int line = 0) =>
        Add(StepKind.Stimulus, expression, (state, args) => handler(state, ArgAt(args, 0)), file, line);

    public Steps Stimulus(
        string expression,
        Func<Value, Value, Value, Value?> handler,
        [CallerFilePath] string file = "",
        [CallerLineNumber] int line = 0) =>
        Add(StepKind.Stimulus, expression, (state, args) => handler(state, ArgAt(args, 0), ArgAt(args, 1)), file, line);

    public Steps Stimulus(
        string expression,
        Func<Value, Value, Value, Value, Value?> handler,
        [CallerFilePath] string file = "",
        [CallerLineNumber] int line = 0) =>
        Add(
            StepKind.Stimulus,
            expression,
            (state, args) => handler(state, ArgAt(args, 0), ArgAt(args, 1), ArgAt(args, 2)),
            file,
            line);

    public Steps Stimulus(
        string expression,
        Func<Value, Value, Value, Value, Value, Value?> handler,
        [CallerFilePath] string file = "",
        [CallerLineNumber] int line = 0) =>
        Add(
            StepKind.Stimulus,
            expression,
            (state, args) => handler(state, ArgAt(args, 0), ArgAt(args, 1), ArgAt(args, 2), ArgAt(args, 3)),
            file,
            line);

    public Steps Stimulus(
        string expression,
        Func<Value, Value, Value, Value, Value, Value, Value?> handler,
        [CallerFilePath] string file = "",
        [CallerLineNumber] int line = 0) =>
        Add(
            StepKind.Stimulus,
            expression,
            (state, args) =>
                handler(state, ArgAt(args, 0), ArgAt(args, 1), ArgAt(args, 2), ArgAt(args, 3), ArgAt(args, 4)),
            file,
            line);

    // ─── Sensor: read-only assertion; returns a value to compare (null = no assertion). ───

    public Steps Sensor(
        string expression,
        Func<Value, Value?> handler,
        [CallerFilePath] string file = "",
        [CallerLineNumber] int line = 0) =>
        Add(StepKind.Sensor, expression, (state, _) => handler(state), file, line);

    public Steps Sensor(
        string expression,
        Func<Value, Value, Value?> handler,
        [CallerFilePath] string file = "",
        [CallerLineNumber] int line = 0) =>
        Add(StepKind.Sensor, expression, (state, args) => handler(state, ArgAt(args, 0)), file, line);

    public Steps Sensor(
        string expression,
        Func<Value, Value, Value, Value?> handler,
        [CallerFilePath] string file = "",
        [CallerLineNumber] int line = 0) =>
        Add(StepKind.Sensor, expression, (state, args) => handler(state, ArgAt(args, 0), ArgAt(args, 1)), file, line);

    public Steps Sensor(
        string expression,
        Func<Value, Value, Value, Value, Value?> handler,
        [CallerFilePath] string file = "",
        [CallerLineNumber] int line = 0) =>
        Add(
            StepKind.Sensor,
            expression,
            (state, args) => handler(state, ArgAt(args, 0), ArgAt(args, 1), ArgAt(args, 2)),
            file,
            line);

    public Steps Sensor(
        string expression,
        Func<Value, Value, Value, Value, Value, Value?> handler,
        [CallerFilePath] string file = "",
        [CallerLineNumber] int line = 0) =>
        Add(
            StepKind.Sensor,
            expression,
            (state, args) => handler(state, ArgAt(args, 0), ArgAt(args, 1), ArgAt(args, 2), ArgAt(args, 3)),
            file,
            line);

    public Steps Sensor(
        string expression,
        Func<Value, Value, Value, Value, Value, Value, Value?> handler,
        [CallerFilePath] string file = "",
        [CallerLineNumber] int line = 0) =>
        Add(
            StepKind.Sensor,
            expression,
            (state, args) =>
                handler(state, ArgAt(args, 0), ArgAt(args, 1), ArgAt(args, 2), ArgAt(args, 3), ArgAt(args, 4)),
            file,
            line);

    /// <summary>
    /// Declares a custom parameter type (optionally with a value renderer for diffs). The type
    /// belongs to the whole project, not to this step class: every step class can name it in its
    /// expressions, including classes that register before this one. Declare each name once.
    /// </summary>
    public Steps Param(
        string name,
        string regexp,
        ParameterTransform? parse = null,
        ParameterFormat? format = null,
        [CallerFilePath] string file = "",
        [CallerLineNumber] int line = 0)
    {
        _parameterTypes = _parameterTypes.Add(
            new ParameterTypeInput(name, regexp, parse, format, SourceFile: file, SourceLine: line));
        return this;
    }

    /// <summary>
    /// Registers <paramref name="compare"/> as the project's comparator for
    /// <paramref name="mediaType"/> — <c>image/png</c>, or a whole type, <c>image/*</c> (ADR 0023).
    /// <para>
    /// Varar compares no images itself. When an image follows a step in an oath, the step's handler
    /// takes it as its last parameter (an <see cref="ImageReference"/>); when the step is a sensor,
    /// the comparator for the image's media type is called with the image the oath points at and
    /// whatever the sensor returned for it, untouched — a <see cref="Value"/>, or any object the
    /// sensor wrapped with <see cref="Value.Opaque"/>. The comparator does all the reading, and
    /// answers null when the two are the same image, or an <see cref="ImageMismatch"/> when they
    /// are not. Throwing fails the step.
    /// </para>
    /// <para>
    /// A media type has one comparator for the whole project, whichever step class registers it;
    /// the exact type wins over the whole type.
    /// </para>
    /// <code>
    /// s.Sensor("The chart looks like this:", (state, image) => Value.Of(Chart.Draw(state)));
    /// s.Comparator("image/svg+xml", (expected, returned) =>
    ///     File.ReadAllText(expected.Path) == ((VString)returned).Str
    ///         ? null
    ///         : new ImageMismatch("the files differ", new ImageContent("image/svg+xml", bytes)));
    /// </code>
    /// </summary>
    public Steps Comparator(
        string mediaType,
        Comparator compare,
        [CallerFilePath] string file = "",
        [CallerLineNumber] int line = 0)
    {
        _comparators = _comparators.Add(new ComparatorRegistration(mediaType, compare, file, line));
        return this;
    }

    private Steps Add(StepKind kind, string expression, StepHandler handler, string file, int line)
    {
        _steps = _steps.Add(new StepInput(expression, file, line, handler, kind));
        return this;
    }

    // Positional arg binding; a missing slot (e.g. a not-yet-appended table/doc string)
    // reads as Null. Exact arity/table semantics are the executor's (T6).
    private static Value ArgAt(IReadOnlyList<Value> args, int index) =>
        index < args.Count ? args[index] : Value.Null;
}
