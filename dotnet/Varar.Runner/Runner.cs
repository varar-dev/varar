using System.Collections.Immutable;
using System.Reflection;
using Varar.Core;

namespace Varar.Runner;

/// <summary>Planning, running, load-steps, and failure rendering. Port of the runner <c>run</c>/<c>render</c>/<c>steps</c>.</summary>
public static class Runner
{
    /// <summary>
    /// Plans one oath. <paramref name="workspace"/> carries every other oath in the project plus the
    /// sections a reference block consumes (ADR 0016); it is required because an adapter that
    /// omitted it would run consumed sections as standalone examples, which is green and wrong.
    /// <paramref name="levels"/> is varar.config.json's <c>diagnostics</c>: the level of each
    /// configurable diagnostic. An adapter passes what its config declares.
    /// </summary>
    public static ExecutionPlan PlanOath(
        string name,
        string source,
        Registry registry,
        OathWorkspace workspace,
        ImmutableDictionary<DiagnosticCode, DiagnosticLevel>? levels = null) =>
        Plan.Run(Parse.Run(name, source), registry, workspace, levels);

    /// <summary>
    /// Per-example display names: each example's planned name (ADR 0017 — flat reporters show the
    /// name alone). Planned names are unique per oath except header-bound rows repeated across
    /// tables; those still get a <c>[n]</c> suffix as a last-resort fallback.
    /// </summary>
    public static ImmutableArray<string> ExampleNames(ExecutionPlan plan)
    {
        var seen = new Dictionary<string, int>(StringComparer.Ordinal);
        var names = ImmutableArray.CreateBuilder<string>();
        foreach (var ex in plan.Examples)
        {
            var baseName = ex.Name;
            int idx = seen.GetValueOrDefault(baseName);
            seen[baseName] = idx + 1;
            names.Add(idx == 0 ? baseName : $"{baseName}[{idx}]");
        }

        return names.ToImmutable();
    }

    /// <summary>Run a single example by index; returns the example failure (null = pass).</summary>
    public static Exception? RunExample(ExecutionPlan plan, Func<string, Value> createContext, int index) =>
        Execute.RunExample(plan, plan.Examples[index], createContext, []);

    /// <summary>
    /// Run a single example by index, releasing its states when it ends (ADR 0021); returns what
    /// the example reports (null = pass) — see <see cref="Execute.RunExample(ExecutionPlan, PlannedExample, ExampleContexts, List{StepObservation}, Func{string, string})"/>.
    /// </summary>
    /// <param name="root">The project's directory, the one <c>varar.config.json</c> is in: an image
    /// block's file (ADR 0023) is resolved against it, so the project's comparator gets a path it
    /// can open. Null leaves the path as planned, relative to the project.</param>
    public static Exception? RunExample(ExecutionPlan plan, ExampleContexts contexts, int index, string? root = null) =>
        Execute.RunExample(
            plan,
            plan.Examples[index],
            contexts,
            [],
            root is null ? null : path => Path.Combine(root, path.Replace('/', Path.DirectorySeparatorChar)));

    /// <summary>
    /// Build a registry by folding every <c>static void Register(Steps)</c> in the assembly. The
    /// classes register in order of full type name (which fixes the order of the registry's steps),
    /// but nothing is compiled until all of them have, so a parameter type declared in any class is
    /// usable in every other — the order does not decide what resolves.
    /// </summary>
    public static Registry LoadSteps(Assembly assembly)
    {
        var registrars = assembly.GetTypes()
            .Select(t => t.GetMethod("Register", BindingFlags.Public | BindingFlags.Static, null, [typeof(Steps)], null))
            .Where(m => m is not null && m.ReturnType == typeof(void))
            .OrderBy(m => m!.DeclaringType!.FullName, StringComparer.Ordinal);

        var steps = new Steps();
        foreach (var m in registrars)
        {
            m!.Invoke(null, [steps]);
        }

        return steps.ToRegistry();
    }

    /// <summary>Human-readable failure rendering anchored to the <c>.md</c>. Reuses the core diff payloads.</summary>
    /// <remarks>
    /// Errors raised while releasing the example's state (ADR 0021) follow the example's own
    /// failure, never replace it; when only releasing failed, they are the whole message.
    /// </remarks>
    public static string RenderFailure(Exception error, string path)
    {
        if (error is ReleaseError)
        {
            return error.Message;
        }

        var own = RenderStepFailure(error, path);
        var released = Releases.Read(error);
        return released.IsEmpty
            ? own
            : own + "\n\nReleasing the example's state also failed:\n" +
              string.Join("\n", released.Select(e => $"  - {e.Message}"));
    }

    private static string RenderStepFailure(Exception error, string path)
    {
        switch (error)
        {
            case CellMismatchError cm:
                var lines = new List<string> { $"Cell mismatch in {path}:" };
                foreach (var cell in cm.Cells)
                {
                    var difference = cell.Difference is null ? string.Empty : $" ({cell.Difference.Summary})";
                    lines.Add(
                        $"  line {cell.Span.StartLine} | {cell.Label} — expected: \"{cell.Expected.Text}\", " +
                        $"actual: \"{cell.Actual.Text}\"{difference}");
                }

                return string.Join("\n", lines);
            default:
                return error.Message;
        }
    }
}
