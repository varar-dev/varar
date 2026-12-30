using System.Collections.Immutable;
using System.Reflection;
using Microsoft.VisualStudio.TestPlatform.ObjectModel;
using Microsoft.VisualStudio.TestPlatform.ObjectModel.Logging;
using Varar.Config;
using Varar.Core;
using Varar.Runner;
using RunnerApi = Varar.Runner.Runner;

namespace Varar.TestAdapter;

/// <summary>
/// Shared discovery/execution logic for the VSTest adapter (ADR 0009). Discovery keys off the built
/// test assembly plus <c>varar.config.json</c> globs, so one <see cref="TestCase"/> is produced per
/// Markdown example — pointing at the <c>.md</c> source line, not adapter internals.
/// </summary>
internal static class VararAdapter
{
    public const string ExecutorUri = "executor://varar";

    private static readonly TestProperty OathPathProperty = TestProperty.Register(
        "Varar.OathPath", "OathPath", typeof(string), typeof(VararAdapter));

    private static readonly TestProperty ExampleIndexProperty = TestProperty.Register(
        "Varar.ExampleIndex", "ExampleIndex", typeof(int), typeof(VararAdapter));

    /// <summary>
    /// Set on a drift <see cref="TestCase"/> instead of <see cref="ExampleIndexProperty"/>: the
    /// rendered drift message. Its presence is what marks the case as a drift leaf rather than an
    /// example, so <see cref="Run"/> can fail it without re-deriving anything.
    /// </summary>
    private static readonly TestProperty DriftMessageProperty = TestProperty.Register(
        "Varar.DriftMessage", "DriftMessage", typeof(string), typeof(VararAdapter));

    /// <summary>
    /// Set on a plan-diagnostic <see cref="TestCase"/> instead of <see cref="ExampleIndexProperty"/>:
    /// the located diagnostic message. Like a drift leaf it always fails, and records no run result
    /// (the run result records examples only).
    /// </summary>
    private static readonly TestProperty DiagnosticMessageProperty = TestProperty.Register(
        "Varar.DiagnosticMessage", "DiagnosticMessage", typeof(string), typeof(VararAdapter));

    /// <summary>
    /// Discover one test per Markdown example under the assembly's workspace, plus one failing test
    /// per drift finding and per error-severity plan diagnostic.
    /// </summary>
    /// <remarks>
    /// Discovery is also where drift is reconciled against <c>varar.lock</c> (ADR 0002) — every
    /// path into the executor funnels through here, and VSTest always discovers before it runs. A
    /// clean pass rewrites the baseline; a paragraph the baseline recorded as an example that now
    /// matches no step becomes a failing drift leaf, so the build goes red until the step is fixed
    /// or the drift is accepted with <c>VARAR_UPDATE=1</c>.
    /// </remarks>
    public static IEnumerable<TestCase> Discover(string source, IMessageLogger? logger) =>
        Discover(source, Workspace.Load, logger, Group.FromEnv());

    /// <summary>
    /// <see cref="Discover(string, IMessageLogger?)"/> with the workspace loader injected, so the
    /// discovery + drift-reconciliation logic can be unit-tested over a temp directory instead of a
    /// built assembly. Same seam rationale as <see cref="ITestReporter"/>. <paramref name="group"/>
    /// is the group picked with <c>VARAR_GROUP</c> (ADR 0020), passed in so a test need not set the
    /// process environment.
    /// </summary>
    internal static IEnumerable<TestCase> Discover(
        string source, Func<string, Workspace?> loadWorkspace, IMessageLogger? logger, string? group = null)
    {
        Workspace? workspace;
        try
        {
            workspace = loadWorkspace(source);
        }
        catch (Exception e)
        {
            logger?.SendMessage(TestMessageLevel.Warning, $"varar: could not load {source}: {e.Message}");
            yield break;
        }

        if (workspace is null)
        {
            yield break;
        }

        var baselineStore = new FileBaselineStore(workspace.Root);
        bool update = IsUpdate();
        var oaths = Discovery.FindOaths(workspace.Config, workspace.Root).ToList();

        // Drop baselines for oaths the config no longer discovers. Reconciliation is per-oath and
        // never sees a path that has gone, so the lock would otherwise accumulate dead entries
        // forever (#70). Once per discovery, keyed off the config globs — which here IS the full
        // set, since VSTest filters the discovered test cases, not the discovery itself.
        DriftDetection.PruneBaselines(
            baselineStore,
            [.. oaths.Select(oath => Discovery.RelPosix(oath, workspace.Root))],
            update);

        // Whether a section is a standalone example depends on whether another oath references it,
        // which is whole-project knowledge (ADR 0016). Built from the config globs — the full set,
        // for the same reason baseline pruning is.
        var oathWorkspace = ProjectWorkspace(oaths, workspace.Root);

        // A group the run cannot use — undeclared, a missing selection file, or a selection file
        // line naming no discovered oath — fails the run with one test, and no example is
        // discovered, so none runs (ADR 0020). Planning, diagnostics and drift still cover every
        // oath: varar.lock never depends on the group.
        var (selector, groupError) = ResolveGroup(workspace, oaths, group);
        if (groupError is not null)
        {
            var groupCase = new TestCase("varar:group", new Uri(ExecutorUri), source)
            {
                DisplayName = "varar:group",
                CodeFilePath = Path.Combine(workspace.Root, "varar.config.json"),
                LineNumber = 1,
            };
            groupCase.SetPropertyValue(DiagnosticMessageProperty, groupError);
            yield return groupCase;
        }

        foreach (var oath in oaths)
        {
            var relName = Discovery.RelPosix(oath, workspace.Root);
            string text;
            Doc doc;
            ExecutionPlan plan;
            try
            {
                text = File.ReadAllText(oath);
                doc = Parse.Run(relName, text);
                plan = Plan.Run(doc, workspace.Registry, oathWorkspace, workspace.Config.Diagnostics);
            }
            catch (Exception e)
            {
                logger?.SendMessage(TestMessageLevel.Warning, $"varar: could not plan {relName}: {e.Message}");
                continue;
            }

            // An authoring mistake the planner reported — an ambiguous step, a broken reference —
            // fails the run (ADR 0016): the oath may plan to no example at all, and a suite must not
            // go green having checked nothing. One failing test per diagnostic, named and worded the
            // same in every port (collectVararExamples in @varar/vitest).
            var seen = new Dictionary<string, int>(StringComparer.Ordinal);
            foreach (var diagnostic in plan.Diagnostics.Where(d => d.Severity == Severity.Error))
            {
                var name = $"varar:diagnostic:{diagnostic.Code.ToWire()}";
                // Two of the same code in one oath would share a test id, and VSTest would report
                // only one of them; the second and later get a [n] suffix, as example names do.
                int n = seen.TryGetValue(name, out var count) ? count : 0;
                seen[name] = n + 1;
                var unique = n == 0 ? name : $"{name}[{n}]";
                var testCase = new TestCase($"{relName}::{unique}", new Uri(ExecutorUri), source)
                {
                    DisplayName = unique,
                    CodeFilePath = oath,
                    LineNumber = diagnostic.Span.StartLine,
                };
                testCase.SetPropertyValue(OathPathProperty, relName);
                testCase.SetPropertyValue(
                    DiagnosticMessageProperty,
                    $"{relName}:{diagnostic.Span.StartLine}:{diagnostic.Span.StartCol}: {diagnostic.Message}");
                yield return testCase;
            }

            // A selection file line of this oath that selects nothing fails the oath with one
            // test, the way a diagnostic does: the selection must not shrink quietly (ADR 0020).
            if (selector is not null && SelectionErrorOf(selector, relName, plan) is { } selectionError)
            {
                var selectionCase = new TestCase($"{relName}::varar:selection", new Uri(ExecutorUri), source)
                {
                    DisplayName = "varar:selection",
                    CodeFilePath = oath,
                    LineNumber = 1,
                };
                selectionCase.SetPropertyValue(OathPathProperty, relName);
                selectionCase.SetPropertyValue(DiagnosticMessageProperty, selectionError);
                yield return selectionCase;
            }

            for (int i = 0; groupError is null && i < plan.Examples.Length; i++)
            {
                var ex = plan.Examples[i];
                var testCase = new TestCase($"{relName}::{ex.Name}", new Uri(ExecutorUri), source)
                {
                    DisplayName = ex.Name,
                    CodeFilePath = oath,
                    LineNumber = ex.Span.StartLine,
                };
                testCase.SetPropertyValue(OathPathProperty, relName);
                testCase.SetPropertyValue(ExampleIndexProperty, i);
                yield return testCase;
            }

            ImmutableArray<Drift> drifts;
            try
            {
                // A paragraph that became an example since the baseline was recorded is reported
                // as the baseline is rewritten — a warning, never a failure (#120).
                drifts = DriftDetection.ReconcileDrift(
                    baselineStore,
                    relName,
                    doc,
                    plan,
                    update,
                    example => Notify(logger, DriftDetection.NewExampleNotice(relName, example)));
            }
            catch (Exception e)
            {
                logger?.SendMessage(TestMessageLevel.Warning, $"varar: could not reconcile {relName}: {e.Message}");
                continue;
            }

            foreach (var drift in drifts)
            {
                var testCase = new TestCase($"{relName}::varar:drift:{drift.Line}", new Uri(ExecutorUri), source)
                {
                    DisplayName = $"drift: {drift.Name}",
                    CodeFilePath = oath,
                    LineNumber = drift.Line,
                };
                testCase.SetPropertyValue(OathPathProperty, relName);
                testCase.SetPropertyValue(
                    DriftMessageProperty,
                    Diagnostics.DriftDetected(drift.Name, drift.Span).Message);
                yield return testCase;
            }
        }
    }

    /// <summary>
    /// A notice for the person running the tests: a VSTest warning (which <c>dotnet test</c> prints
    /// in a normal run), or stderr when there is no logger.
    /// </summary>
    private static void Notify(IMessageLogger? logger, string message)
    {
        if (logger is null)
        {
            Console.Error.WriteLine(message);
        }
        else
        {
            logger.SendMessage(TestMessageLevel.Warning, message);
        }
    }

    /// <summary>
    /// Whether drift should be accepted and re-recorded instead of failing the run —
    /// <c>VARAR_UPDATE=1</c>/<c>true</c>, the same switch every other port honours.
    /// </summary>
    private static bool IsUpdate() =>
        Environment.GetEnvironmentVariable("VARAR_UPDATE") is "1" or "true";

    /// <summary>Execute the given test cases, grouped by source, reporting one result each.</summary>
    public static void Run(IEnumerable<TestCase> tests, ITestReporter reporter, IMessageLogger? logger) =>
        Run(tests, Workspace.Load, reporter, logger, Group.FromEnv());

    /// <summary>
    /// <see cref="Run(IEnumerable{TestCase}, ITestReporter, IMessageLogger?)"/> with the workspace
    /// loader injected — the unit-testable counterpart, paired with <see cref="ITestReporter"/>.
    /// </summary>
    internal static void Run(
        IEnumerable<TestCase> tests,
        Func<string, Workspace?> loadWorkspace,
        ITestReporter reporter,
        IMessageLogger? logger,
        string? group = null)
    {
        foreach (var bySource in tests.GroupBy(t => t.Source))
        {
            Workspace? workspace;
            try
            {
                workspace = loadWorkspace(bySource.Key);
            }
            catch (Exception e)
            {
                logger?.SendMessage(TestMessageLevel.Warning, $"varar: could not load {bySource.Key}: {e.Message}");
                continue;
            }

            if (workspace is null)
            {
                continue;
            }

            var registry = workspace.Registry;
            var planCache = new Dictionary<string, ExecutionPlan>(StringComparer.Ordinal);
            OathWorkspace? oathWorkspace = null;
            // Run results for the language server (ADR 0014). VSTest reports test by test with no
            // end-of-run hook, so results accumulate here and are written once this source's
            // test cases are done.
            // A group run's results go under .varar/<group>/, beside the full run's (ADR 0020).
            var results = new Results(group);
            var sourceCache = new Dictionary<string, string>(StringComparer.Ordinal);
            // Each example's states come from the step classes' factories, and are disposed when
            // it ends (ADR 0021). Every factory's run context carries the group (ADR 0020).
            var contexts = StateContexts.Of(registry, group);
            // The group's selector, resolved against the oaths on disk now: the run, not an
            // earlier discovery, decides what runs. Null with no group picked.
            var (selector, groupError) = ResolveGroup(
                workspace, Discovery.FindOaths(workspace.Config, workspace.Root), group);
            // Per oath, the keys of the examples the group selects.
            var selectedCache = new Dictionary<string, ImmutableHashSet<string>>(StringComparer.Ordinal);

            foreach (var testCase in bySource)
            {
                var oathPath = testCase.GetPropertyValue(OathPathProperty) as string;

                // A drift leaf carries its message instead of an example index, and always fails —
                // the build stays red until the step is fixed or the drift is accepted (ADR 0002).
                // So does a plan-diagnostic leaf, until the authoring mistake is fixed (ADR 0016).
                if ((testCase.GetPropertyValue(DriftMessageProperty)
                        ?? testCase.GetPropertyValue(DiagnosticMessageProperty)) is string failureMessage)
                {
                    reporter.RecordStart(testCase);
                    var driftResult = new TestResult(testCase)
                    {
                        Outcome = TestOutcome.Failed,
                        ErrorMessage = failureMessage,
                    };
                    reporter.RecordResult(driftResult);
                    reporter.RecordEnd(testCase, driftResult.Outcome);
                    continue;
                }

                int index = testCase.GetPropertyValue(ExampleIndexProperty, -1);
                if (oathPath is null || index < 0)
                {
                    continue;
                }

                reporter.RecordStart(testCase);
                var result = new TestResult(testCase);
                if (groupError is not null)
                {
                    // The group cannot be used: no example runs (ADR 0020).
                    result.Outcome = TestOutcome.Failed;
                    result.ErrorMessage = groupError;
                    reporter.RecordResult(result);
                    reporter.RecordEnd(testCase, result.Outcome);
                    continue;
                }

                try
                {
                    // Built once per run: whether a section is a standalone example depends on
                    // whether another oath references it (ADR 0016).
                    oathWorkspace ??= ProjectWorkspace(
                        Discovery.FindOaths(workspace.Config, workspace.Root), workspace.Root);
                    if (!planCache.TryGetValue(oathPath, out var plan))
                    {
                        plan = RunnerApi.PlanOath(
                            oathPath,
                            File.ReadAllText(Path.Combine(workspace.Root, oathPath)),
                            workspace.Registry,
                            oathWorkspace,
                            workspace.Config.Diagnostics);
                        planCache[oathPath] = plan;
                    }

                    var example = plan.Examples[index];
                    // Lines in THIS oath. A step a reference block spliced in from another oath
                    // (ADR 0016) contributes none: its line belongs to that document, and a
                    // line-wash renderer would decorate an unrelated sentence here.
                    var lines = example.Steps
                        .Where(step => step.DocPath is null)
                        .Select(step => step.MatchSpan.StartLine)
                        .Distinct()
                        .ToImmutableArray();
                    var referenced = ReferencedSources(plan, oathWorkspace);
                    var source = sourceCache.TryGetValue(oathPath, out var cached)
                        ? cached
                        : sourceCache[oathPath] = File.ReadAllText(Path.Combine(workspace.Root, oathPath));

                    if (selector is not null)
                    {
                        if (!selectedCache.TryGetValue(oathPath, out var selected))
                        {
                            // A selection error selects nothing here; the oath's varar:selection
                            // test is what fails.
                            selected = SelectionErrorOf(selector, oathPath, plan) is null
                                ? Group.SelectedKeys(selector, oathPath, plan.Examples)
                                : [];
                            selectedCache[oathPath] = selected;
                        }

                        if (!selected.Contains(example.Key))
                        {
                            // Outside the group: VSTest's own skip, so the count of what didn't
                            // run is on screen, and `skipped` in the run result (ADR 0020).
                            result.Outcome = TestOutcome.Skipped;
                            result.ErrorMessage = $"not in the group picked with VARAR_GROUP={group}";
                            results.Record(
                                oathPath,
                                source,
                                new ExampleResult(example.Name, ExampleStatus.Skipped, lines),
                                referenced);
                            reporter.RecordResult(result);
                            reporter.RecordEnd(testCase, result.Outcome);
                            continue;
                        }
                    }

                    var failure = RunnerApi.RunExample(plan, contexts, index, workspace.Root);
                    if (failure is null)
                    {
                        result.Outcome = TestOutcome.Passed;
                        results.Record(
                            oathPath,
                            source,
                            new ExampleResult(example.Name, ExampleStatus.Passed, lines),
                            referenced);
                    }
                    else
                    {
                        // A release error is reported beside the example's own failure, never
                        // instead of it (ADR 0021): as an AggregateException, the example's
                        // failure first. A passed example whose release failed fails.
                        var reported = Releases.Reported(failure);
                        result.Outcome = TestOutcome.Failed;
                        result.ErrorMessage = RunnerApi.RenderFailure(failure, oathPath);
                        if (!ReferenceEquals(reported, failure))
                        {
                            result.ErrorStackTrace = reported.ToString();
                        }

                        // Recorded from the exception itself: Failures.ToFailure reads the anchor
                        // the executor attached to it, so an editor underlines the failing step.
                        var (stepFailure, releaseFailures) = Failures.ToExampleFailures(
                            failure, oathPath, lines.Length > 0 ? lines[0] : 0);
                        results.Produce(failure);
                        results.Record(
                            oathPath,
                            source,
                            new ExampleResult(
                                example.Name,
                                ExampleStatus.Failed,
                                lines,
                                stepFailure,
                                releaseFailures),
                            referenced);
                    }
                }
                catch (Exception e)
                {
                    result.Outcome = TestOutcome.Failed;
                    result.ErrorMessage = e.Message;
                }

                reporter.RecordResult(result);
                reporter.RecordEnd(testCase, result.Outcome);
            }

            results.FlushAll(workspace.Root);
        }
    }

    /// <summary>
    /// The selector of the picked <paramref name="group"/> (null when none was picked), or the
    /// message of why the run cannot use it: an undeclared group, a missing selection file, or a
    /// selection file line naming no discovered oath (ADR 0020).
    /// </summary>
    private static (ResolvedSelector? Selector, string? Error) ResolveGroup(
        Workspace workspace, IReadOnlyList<string> oaths, string? group)
    {
        if (group is null)
        {
            return (null, null);
        }

        var oathPaths = oaths.Select(oath => Discovery.RelPosix(oath, workspace.Root)).ToList();
        try
        {
            var selector = Group.Resolve(workspace.Root, workspace.Config, group, oathPaths);
            Group.CheckStrayLines(selector, oathPaths);
            return (selector, null);
        }
        catch (Exception e) when (e is GroupException or SelectionError)
        {
            return (null, e.Message);
        }
    }

    /// <summary>Why <paramref name="selector"/> fails this oath (a selection file line selecting nothing), or null.</summary>
    private static string? SelectionErrorOf(ResolvedSelector selector, string oathPath, ExecutionPlan plan)
    {
        try
        {
            Group.SelectedKeys(selector, oathPath, plan.Examples);
            return null;
        }
        catch (SelectionError e)
        {
            return e.Message;
        }
    }

    /// <summary>
    /// The source of every oath this plan's steps were spliced in from (ADR 0016). Their hashes go
    /// in the run record, so a consumer can tell a stale failure from a live one.
    /// </summary>
    private static IReadOnlyDictionary<string, string> ReferencedSources(
        ExecutionPlan plan,
        OathWorkspace workspace)
    {
        var out_ = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var step in plan.Examples.SelectMany(e => e.Steps))
        {
            if (step.DocPath is not null && workspace.Docs.TryGetValue(step.DocPath, out var doc))
            {
                out_[step.DocPath] = doc.Source;
            }
        }

        return out_;
    }

    /// <summary>
    /// Parses every discovered oath so references resolve and consumed sections are recognised
    /// (ADR 0016). Parsing runs no step code, so this is cheap.
    /// </summary>
    private static OathWorkspace ProjectWorkspace(IEnumerable<string> oaths, string root)
    {
        var docs = new List<Doc>();
        foreach (var oath in oaths)
        {
            try
            {
                docs.Add(Parse.Run(Discovery.RelPosix(oath, root), File.ReadAllText(oath)));
            }
            catch (IOException)
            {
                // A file that vanished between discovery and read contributes nothing.
            }
        }

        return Reference_.BuildWorkspace(docs);
    }

    /// <summary>The built test assembly plus its workspace root (nearest <c>varar.config.json</c>) and registry.</summary>
    internal sealed class Workspace
    {
        internal Workspace(string root, ParsedConfig config, Registry registry)
        {
            Root = root;
            Config = config;
            Registry = registry;
        }

        public string Root { get; }

        public ParsedConfig Config { get; }

        public Registry Registry { get; }

        public static Workspace? Load(string source)
        {
            var root = FindRoot(Path.GetDirectoryName(Path.GetFullPath(source)));
            if (root is null)
            {
                return null;
            }

            var assembly = Assembly.LoadFrom(source);
            return new Workspace(root, ConfigFile.Load(root), RunnerApi.LoadSteps(assembly));
        }

        private static string? FindRoot(string? start)
        {
            var dir = start;
            while (dir is not null)
            {
                if (File.Exists(Path.Combine(dir, "varar.config.json")))
                {
                    return dir;
                }

                dir = Path.GetDirectoryName(dir);
            }

            return null;
        }
    }
}

/// <summary>The subset of the framework handle the adapter needs — lets the run logic be unit-tested.</summary>
internal interface ITestReporter
{
    void RecordStart(TestCase testCase);

    void RecordResult(TestResult result);

    void RecordEnd(TestCase testCase, TestOutcome outcome);

}
