using System.Collections.Immutable;
using System.Text.Json;
using Microsoft.VisualStudio.TestPlatform.ObjectModel;
using Varar.Config;
using Varar.Core;
using Xunit;
using VsTestResult = Microsoft.VisualStudio.TestPlatform.ObjectModel.TestResult;

namespace Varar.TestAdapter.Tests;

/// <summary>
/// The adapter disposes each example's state when it ends (ADR 0021), and reports a release error
/// beside the example's own failure — an <see cref="AggregateException"/>, the example's failure
/// first — never instead of it. A passed example whose release failed fails. Both land in the run
/// result as <c>releaseFailures</c>. The cross-port counterpart is bundle <c>30-state-release</c>.
/// </summary>
public class StateReleaseTests
{
    [Fact]
    public void APassedExampleWhoseReleaseFailsFails()
    {
        using var w = new TempWorkspace("# Vault\n\nThe vault jams when it is closed.\n");

        var result = w.RunAll().Single();

        Assert.Equal(TestOutcome.Failed, result.Outcome);
        Assert.Equal("releasing the example's state failed: the vault jammed", result.ErrorMessage);
        var example = w.RunResultExample();
        Assert.Equal("failed", example.GetProperty("status").GetString());
        Assert.False(example.TryGetProperty("failure", out _));
        var released = Assert.Single(example.GetProperty("releaseFailures").EnumerateArray().ToList());
        Assert.Equal(3, released.GetProperty("line").GetInt32());
        Assert.Equal("the vault jammed", released.GetProperty("message").GetString());
    }

    [Fact]
    public void AReleaseErrorIsReportedBesideTheExamplesOwnFailure()
    {
        using var w = new TempWorkspace("# Vault\n\nThe vault jams when it is closed. The alarm goes off.\n");

        var result = w.RunAll().Single();

        Assert.Equal(TestOutcome.Failed, result.Outcome);
        Assert.StartsWith("the alarm went off", result.ErrorMessage);
        Assert.Contains("the vault jammed", result.ErrorMessage);
        Assert.StartsWith(typeof(AggregateException).FullName, result.ErrorStackTrace);
        var example = w.RunResultExample();
        Assert.Equal("the alarm went off", example.GetProperty("failure").GetProperty("message").GetString());
        Assert.Equal(
            "the vault jammed",
            Assert.Single(example.GetProperty("releaseFailures").EnumerateArray().ToList())
                .GetProperty("message").GetString());
    }

    [Fact]
    public void APassingExampleWhoseReleaseSucceedsPassesWithNoReleaseFailures()
    {
        using var w = new TempWorkspace("# Vault\n\nThe vault closes.\n");

        Assert.Equal(TestOutcome.Passed, w.RunAll().Single().Outcome);
        Assert.False(w.RunResultExample().TryGetProperty("releaseFailures", out _));
        Assert.Equal(3, w.RunResultVersion());
    }

    internal static class VaultSteps
    {
        public static void Register(Steps s)
        {
            s.State(run => new Vault(new Lock()));
            s.Stimulus("The vault closes", _ => null);
            s.Stimulus("The vault jams when it is closed", vault =>
            {
                ((Vault)vault).Lock.Jammed = true;
                return null;
            });
            s.Stimulus("The alarm goes off", _ => throw new InvalidOperationException("the alarm went off"));
        }
    }

    private sealed record Vault(Lock Lock) : Value, IDisposable
    {
        public void Dispose()
        {
            if (Lock.Jammed)
            {
                throw new InvalidOperationException("the vault jammed");
            }
        }
    }

    private sealed class Lock
    {
        public bool Jammed { get; set; }
    }

    private sealed class TempWorkspace : IDisposable
    {
        public TempWorkspace(string oath)
        {
            Directory.CreateDirectory(Path.Combine(Root, "varar"));
            File.WriteAllText(
                Path.Combine(Root, "varar.config.json"),
                """{ "docs": { "include": ["varar/**/*.md"], "exclude": [] } }""");
            File.WriteAllText(Path.Combine(Root, "varar", "v.md"), oath);
            Workspace = new VararAdapter.Workspace(
                Root, ConfigFile.Load(Root), Runner.Runner.LoadSteps(typeof(VaultSteps).Assembly));
        }

        public string Root { get; } =
            Path.Combine(Path.GetTempPath(), "varar-adapter-" + Guid.NewGuid().ToString("N"));

        private VararAdapter.Workspace Workspace { get; }

        public ImmutableArray<VsTestResult> RunAll()
        {
            var cases = VararAdapter.Discover("csharp-vstest.dll", _ => Workspace, null).ToList();
            var reporter = new RecordingReporter();
            VararAdapter.Run(cases, _ => Workspace, reporter, null);
            return reporter.Results;
        }

        public JsonElement RunResultExample() =>
            Assert.Single(RunResult().GetProperty("examples").EnumerateArray().ToList());

        public int RunResultVersion() => RunResult().GetProperty("version").GetInt32();

        private JsonElement RunResult() =>
            JsonDocument.Parse(File.ReadAllText(Path.Combine(Root, ".varar", "varar", "v.md.json"))).RootElement;

        public void Dispose() => Directory.Delete(Root, recursive: true);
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
