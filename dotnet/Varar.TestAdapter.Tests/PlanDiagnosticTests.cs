using System.Collections.Immutable;
using Microsoft.VisualStudio.TestPlatform.ObjectModel;
using VsTestResult = Microsoft.VisualStudio.TestPlatform.ObjectModel.TestResult;
using Varar;
using Varar.Config;
using Xunit;

namespace Varar.TestAdapter.Tests;

/// <summary>
/// Plan diagnostics fail the run (ADR 0016): an ambiguous step or a broken reference plans to no
/// example, so without a failing test the suite would be green having checked nothing. Discovery
/// emits one failing test per error-severity diagnostic, named <c>varar:diagnostic:&lt;code&gt;</c>
/// and located at the diagnostic's span. The end-to-end counterpart is the adapter smoke contract's
/// <c>diagnostic-fails</c> check.
/// </summary>
public class PlanDiagnosticTests
{
    [Fact]
    public void ADanglingReferenceIsAFailingTestLocatedAtTheLink()
    {
        using var w = new TempWorkspace("# Dangling\n\n[Nowhere](./nowhere.md)\n");

        var cases = w.Discover();

        // The oath plans to no example: the diagnostic is all there is.
        var diagnostic = Assert.Single(cases);
        Assert.Equal("varar/d.md::varar:diagnostic:reference-not-found", diagnostic.FullyQualifiedName);
        Assert.Equal(3, diagnostic.LineNumber);
        var result = w.Run(diagnostic);
        Assert.Equal(TestOutcome.Failed, result.Outcome);
        Assert.StartsWith(
            "varar/d.md:3:1: Reference to \"Nowhere\" points at \"varar/nowhere.md\", which is not an oath in this workspace.",
            result.ErrorMessage);
        // No run record: the run result records examples only.
        Assert.False(Directory.Exists(Path.Combine(w.Root, ".varar")), "a diagnostic must write no run record");
    }

    [Fact]
    public void AnAmbiguousStepIsAFailingTestLocatedAtTheStep()
    {
        using var w = new TempWorkspace("# Ambiguous\n\nI double the count.\n");

        var diagnostic = Assert.Single(w.Discover(), c => c.FullyQualifiedName.Contains("varar:diagnostic:"));

        Assert.Equal("varar/d.md::varar:diagnostic:ambiguous-match", diagnostic.FullyQualifiedName);
        var result = w.Run(diagnostic);
        Assert.Equal(TestOutcome.Failed, result.Outcome);
        Assert.StartsWith("varar/d.md:3:1: Ambiguous step: \"I double the count\"\nMatched by:\n", result.ErrorMessage);
    }

    [Fact]
    public void AnOathInWhichNoSentenceMatchesAStepIsAFailingTestLocatedAtItsHeading()
    {
        // #220
        using var w = new TempWorkspace("Opening prose.\n\n# Prose\n\nNothing here matches a step.\n");

        var diagnostic = Assert.Single(w.Discover());

        Assert.Equal("varar/d.md::varar:diagnostic:oath-without-examples", diagnostic.FullyQualifiedName);
        Assert.Equal(3, diagnostic.LineNumber);
        var result = w.Run(diagnostic);
        Assert.Equal(TestOutcome.Failed, result.Outcome);
        Assert.StartsWith(
            "varar/d.md:3:1: This oath has no example: no sentence in it matches a step.",
            result.ErrorMessage);
    }

    [Fact]
    public void AnExampleWithoutASensorIsAFailingTestWhenTheConfigMakesItAnError()
    {
        // #220
        using var w = new TempWorkspace(
            "# Counting\n\nI increment.\n", """{ "example-without-sensor": "error" }""");

        var cases = w.Discover();

        var diagnostic = Assert.Single(cases, c => c.FullyQualifiedName.Contains("varar:diagnostic:"));
        Assert.Equal("varar/d.md::varar:diagnostic:example-without-sensor", diagnostic.FullyQualifiedName);
        Assert.Equal(3, diagnostic.LineNumber);
        var result = w.Run(diagnostic);
        Assert.Equal(TestOutcome.Failed, result.Outcome);
        Assert.StartsWith(
            "varar/d.md:3:1: This example has no sensor, so it checks nothing but that its steps don't throw.",
            result.ErrorMessage);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("""{ "example-without-sensor": "warn" }""")]
    [InlineData("""{ "example-without-sensor": "off" }""")]
    public void AnExampleWithoutASensorDoesNotFailTheRunAtAnyOtherLevel(string? diagnostics)
    {
        // A warning by default: authoring tools show it, a run ignores it.
        using var w = new TempWorkspace("# Counting\n\nI increment.\n", diagnostics);

        var example = Assert.Single(w.Discover());

        Assert.DoesNotContain("varar:diagnostic:", example.FullyQualifiedName);
        Assert.Equal(TestOutcome.Passed, w.Run(example).Outcome);
    }

    [Fact]
    public void AnOathWithoutDiagnosticsHasNoDiagnosticTest()
    {
        using var w = new TempWorkspace("- I increment.\n- The count is 1.\n");

        Assert.DoesNotContain(w.Discover(), c => c.FullyQualifiedName.Contains("varar:diagnostic:"));
    }

    private sealed class TempWorkspace : IDisposable
    {
        // `diagnostics` is the config's `diagnostics` object as JSON; null leaves the key out.
        public TempWorkspace(string oath, string? diagnostics = null)
        {
            Directory.CreateDirectory(Path.Combine(Root, "varar"));
            File.WriteAllText(
                Path.Combine(Root, "varar.config.json"),
                $$"""{ "docs": { "include": ["varar/**/*.md"], "exclude": [] }, "diagnostics": {{diagnostics ?? "null"}} }""");
            File.WriteAllText(Path.Combine(Root, "varar", "d.md"), oath);
            Workspace = new VararAdapter.Workspace(
                Root, ConfigFile.Load(Root), Runner.Runner.LoadSteps(typeof(AmbiguousSteps).Assembly));
        }

        public string Root { get; } =
            Path.Combine(Path.GetTempPath(), "varar-adapter-" + Guid.NewGuid().ToString("N"));

        private VararAdapter.Workspace Workspace { get; }

        public IReadOnlyList<TestCase> Discover() =>
            [.. VararAdapter.Discover("csharp-vstest.dll", _ => Workspace, null)];

        public VsTestResult Run(TestCase testCase)
        {
            var reporter = new RecordingReporter();
            VararAdapter.Run([testCase], _ => Workspace, reporter, null);
            return Assert.Single(reporter.Results);
        }

        public void Dispose() => Directory.Delete(Root, recursive: true);
    }

    // Two step definitions that both match "I double the count" — an ambiguous match.
    internal static class AmbiguousSteps
    {
        public static void Register(Steps s)
        {
            s.Stimulus("I double the count", state => state);
            s.Stimulus("I double the count/tally", state => state);
        }
    }

    private sealed class RecordingReporter : ITestReporter
    {
        private readonly List<VsTestResult> _results = [];

        public ImmutableArray<VsTestResult> Results => [.. _results];

        public void RecordStart(TestCase testCase)
        {
        }

        public void RecordResult(VsTestResult result) => _results.Add(result);

        public void RecordEnd(TestCase testCase, TestOutcome outcome)
        {
        }
    }
}
