using System.Collections.Immutable;
using CucumberExpressions;

namespace Varar.Core;

/// <summary>
/// A step handler: receives the current immutable state plus the arguments captured from
/// the expression, and returns the next state (stimulus) or a value to compare (sensor).
/// The core treats the return as opaque; the executor (T6) interprets it.
/// </summary>
public delegate object? StepHandler(Value state, IReadOnlyList<Value> arguments);

/// <summary>One registered step definition. Port of <c>StepRegistration</c> in registry.ts.</summary>
/// <param name="Scan">Derived from <paramref name="Compiled"/> when the step is registered: what the matcher scans sentences with.</param>
public sealed record StepRegistration(
    string Expression,
    string ExpressionSourceFile,
    int ExpressionSourceLine,
    StepHandler Handler,
    CucumberExpression Compiled,
    StepKind? Kind,
    StepScan Scan);

/// <summary>
/// A step registration as data, without the compiled expression: <see cref="Registry.Build"/>
/// compiles it once every parameter type in the project is known.
/// </summary>
internal sealed record StepInput(
    string Expression,
    string ExpressionSourceFile,
    int ExpressionSourceLine,
    StepHandler Handler,
    StepKind? Kind = null);

/// <summary>A custom parameter type projected to the <c>{name, regexp}</c> conformance wire shape.</summary>
public sealed record CustomParameterType(string Name, string Regexp);

/// <summary>
/// A parameter-type declaration as data (mirrors <c>ParameterTypeInput</c>). The source location is
/// where <c>Param</c> was called — only used to say where two declarations of one name collide.
/// </summary>
internal sealed record ParameterTypeInput(
    string Name,
    string Regexp,
    ParameterTransform? Parse = null,
    ParameterFormat? Format = null,
    bool UseForSnippets = true,
    string SourceFile = "",
    int SourceLine = 0);

/// <summary>Produces a fresh initial state for one step file (a fresh context per example).</summary>
public delegate Value ContextFactory();

/// <summary>
/// The immutable step/parameter-type registry. Port of <c>registry.ts</c>. <see cref="ParameterTypes"/>
/// is a shared-mutable cucumber registry (as in the reference); <see cref="Steps"/>,
/// <see cref="CustomParameterTypes"/>, <see cref="Formats"/>, and <see cref="ContextFactories"/>
/// are copied on each update.
/// <para>
/// Parameter types live in <b>one registry for the whole project</b>: a type declared in any step
/// class is usable by name in every other, whatever order the classes register in. That is what
/// <see cref="Build"/> is for — it takes every declaration and every step as data, defines all the
/// parameter types first, and only then compiles the expressions. The incremental
/// <see cref="AddStep"/> / <see cref="DefineParameterType"/> pair compiles as it goes, so there a
/// type must be defined before the step that names it.
/// </para>
/// <para>
/// <see cref="ContextFactories"/> (keyed by the step file's caller path) carries what the
/// TypeScript facade keeps in its module-scope <c>contextFactoriesByFile</c> — threaded through
/// the registry here because the .NET port uses the injected-Registrar model (no globals).
/// </para>
/// </summary>
public sealed record Registry(
    ImmutableArray<StepRegistration> Steps,
    ParameterTypeRegistry ParameterTypes,
    ImmutableArray<CustomParameterType> CustomParameterTypes,
    ImmutableDictionary<string, ParameterFormat> Formats,
    ImmutableDictionary<string, RunContextFactory> ContextFactories)
{
    /// <summary>The project's comparators (ADR 0023), in registration order.</summary>
    public ImmutableArray<ComparatorRegistration> Comparators { get; init; } = [];

    internal static Registry Create() => new(
        ImmutableArray<StepRegistration>.Empty,
        ParameterTypeRegistry.CreateDefault(),
        ImmutableArray<CustomParameterType>.Empty,
        // The built-in {emph} renders a mismatch back in single-asterisk emphasis. The other
        // built-ins write a value the way the oath does, so a mismatch on one can be accepted
        // (ADR 0024).
        ImmutableDictionary<string, ParameterFormat>.Empty
            .SetItem("emph", v => v is VString s ? "*" + s.Str + "*" : v.ToString()!)
            .SetItem("int", CellDiffs.RenderCellValue)
            .SetItem("float", CellDiffs.RenderCellValue)
            .SetItem("word", CellDiffs.RenderCellValue)
            .SetItem("string", FormatString),
        ImmutableDictionary<string, RunContextFactory>.Empty);

    /// <summary>
    /// How a {string} is written: in double quotes, in single quotes when the text has a double
    /// quote and no single one, and with the double quotes escaped when it has both.
    /// </summary>
    public static string FormatString(Value value)
    {
        var text = CellDiffs.RenderCellValue(value);
        if (!text.Contains('"'))
        {
            return "\"" + text + "\"";
        }

        return text.Contains('\'')
            ? "\"" + text.Replace("\"", "\\\"") + "\""
            : "'" + text + "'";
    }

    /// <summary>
    /// The eager, low-level fold: compiles <paramref name="input"/> now, against the parameter types
    /// defined <i>so far</i>. Order-dependent — a type must already be defined. Project loading goes
    /// through <see cref="Build"/>, which is not.
    /// </summary>
    internal static Registry AddStep(Registry registry, StepInput input)
    {
        var duplicate = registry.Steps.FirstOrDefault(s => s.Expression == input.Expression);
        if (duplicate is not null)
        {
            throw new InvalidOperationException(
                $"duplicate step definition for \"{input.Expression}\" at " +
                $"{duplicate.ExpressionSourceFile}:{duplicate.ExpressionSourceLine} and " +
                $"{input.ExpressionSourceFile}:{input.ExpressionSourceLine}");
        }

        CucumberExpression compiled;
        try
        {
            compiled = new CucumberExpression(input.Expression, registry.ParameterTypes);
        }
        catch (UndefinedParameterTypeException e)
        {
            throw new InvalidOperationException(
                $"Undefined parameter type {{{e.UndefinedParameterTypeName}}} in step \"{input.Expression}\" at " +
                $"{input.ExpressionSourceFile}:{input.ExpressionSourceLine}: no step file declares it",
                e);
        }

        var registration = new StepRegistration(
            input.Expression,
            input.ExpressionSourceFile,
            input.ExpressionSourceLine,
            input.Handler,
            compiled,
            input.Kind,
            StepIndex.ScanOf(compiled));
        return registry with { Steps = registry.Steps.Add(registration) };
    }

    /// <summary>
    /// Builds the project's registry from everything every step class registered: all the
    /// parameter types are defined first, then each expression is compiled against the full set.
    /// So a step may name a type that a class registered <i>after</i> it declares. Steps keep their
    /// registration order. A name declared twice, a step expression registered twice, and an
    /// expression naming a type nobody declares each fail here, naming the source locations —
    /// parameter-type errors, then comparator errors (ADR 0023: a media type has one comparator for
    /// the whole project too), then step errors. The messages are a cross-port contract, pinned
    /// word for word by <c>conformance/registry/cases</c>.
    /// </summary>
    internal static Registry Build(
        IEnumerable<ParameterTypeInput> parameterTypes,
        IEnumerable<StepInput> steps,
        IEnumerable<KeyValuePair<string, RunContextFactory>> contextFactories,
        IEnumerable<ComparatorRegistration>? comparators = null)
    {
        var registry = Create();
        var declared = new Dictionary<string, ParameterTypeInput>(StringComparer.Ordinal);
        foreach (var input in parameterTypes)
        {
            // Checked before the built-in rule: a second declaration of a custom name would
            // otherwise be reported as redeclaring a built-in, since the first is defined by now.
            if (declared.TryGetValue(input.Name, out var first))
            {
                throw new InvalidOperationException(
                    $"duplicate parameter type {{{input.Name}}} at {first.SourceFile}:{first.SourceLine} and " +
                    $"{input.SourceFile}:{input.SourceLine}: a parameter type is declared once for the whole project");
            }

            if (registry.ParameterTypes.LookupByTypeName(input.Name) is not null)
            {
                throw new InvalidOperationException(
                    $"parameter type {{{input.Name}}} at {input.SourceFile}:{input.SourceLine} " +
                    "redeclares a built-in parameter type");
            }

            declared[input.Name] = input;
            registry = DefineParameterType(registry, input);
        }

        var registered = new Dictionary<string, ComparatorRegistration>(StringComparer.Ordinal);
        var allComparators = ImmutableArray.CreateBuilder<ComparatorRegistration>();
        foreach (var comparator in comparators ?? [])
        {
            if (!Core.Comparators.IsMediaTypePattern(comparator.MediaType))
            {
                throw new InvalidOperationException(
                    $"comparator for \"{comparator.MediaType}\" at {comparator.SourceFile}:{comparator.SourceLine}: " +
                    "a comparator is registered for a media type (image/png) or a whole type (image/*)");
            }

            if (registered.TryGetValue(comparator.MediaType, out var first))
            {
                throw new InvalidOperationException(
                    $"duplicate comparator for {comparator.MediaType} at {first.SourceFile}:{first.SourceLine} and " +
                    $"{comparator.SourceFile}:{comparator.SourceLine}: a media type has one comparator for the whole project");
            }

            registered[comparator.MediaType] = comparator;
            allComparators.Add(comparator);
        }

        registry = registry with { Comparators = allComparators.ToImmutable() };
        registry = steps.Aggregate(registry, AddStep);
        return registry with { ContextFactories = registry.ContextFactories.SetItems(contextFactories) };
    }

    /// <summary>
    /// The eager, low-level fold: defines one type, visible only to steps added <i>afterwards</i>
    /// (order-dependent — see <see cref="Build"/>). A name already taken, built-in or custom, throws.
    /// </summary>
    internal static Registry DefineParameterType(Registry registry, ParameterTypeInput input)
    {
        var transform = input.Parse ?? (groups => Value.Of(groups[0] ?? string.Empty));
        var parameterType = new VararParameterType(
            input.Name,
            [input.Regexp],
            typeof(object),
            transform,
            useForSnippets: input.UseForSnippets);

        // Mutates the shared cucumber registry, so later step compilations resolve the type.
        registry.ParameterTypes.Define(parameterType);

        var customTypes = registry.CustomParameterTypes.Add(new CustomParameterType(input.Name, input.Regexp));
        var formats = input.Format is null ? registry.Formats : registry.Formats.SetItem(input.Name, input.Format);
        return registry with { CustomParameterTypes = customTypes, Formats = formats };
    }
}
