using System.Collections.Immutable;
using System.Text.Json;
using Microsoft.VisualStudio.TestPlatform.ObjectModel;
using Varar.Config;
using Varar.Core;
using Varar.Runner;
using Xunit;
using VsTestResult = Microsoft.VisualStudio.TestPlatform.ObjectModel.TestResult;

namespace Varar.TestAdapter.Tests;

/// <summary>
/// <c>VARAR_GROUP</c> filters a run (ADR 0020): an example outside the group is reported with
/// VSTest's own skip and recorded as <c>skipped</c> under <c>.varar/&lt;group&gt;/</c>; a group the
/// run cannot use fails it before any example runs; the state factory receives the group. The
/// end-to-end counterpart is the adapter smoke contract's <c>group-skips</c> and
/// <c>unknown-group-fails</c> checks.
/// </summary>
public class GroupTests
{
    private const string Oath =
        "# Levels\n\n<!-- @smoke -->\nThe level is noted.\n\n---\n\nThe level is noted again.\n";

    private const string Groups = """
        "groups": {
          "smoke": { "select": "tag", "tags": ["smoke"] },
          "listed": { "select": "file", "path": "listed.select" },
          "gone": { "select": "file", "path": "gone.select" }
        }
        """;

    [Fact]
    public void AnExampleOutsideTheGroupIsSkippedAndRecordedUnderTheGroup()
    {
        using var w = new TempWorkspace(Oath);
        LevelSteps.Seen.Clear();

        var results = w.RunAll("smoke");

        Assert.Equal([TestOutcome.Passed, TestOutcome.Skipped], results.Select(r => r.Outcome));
        // The factory ran for the selected example only, and saw the group.
        Assert.Equal(["smoke"], LevelSteps.Seen);
        var record = w.RunResult("smoke");
        Assert.Equal("smoke", record.GetProperty("group").GetString());
        Assert.Equal(
            ["passed", "skipped"],
            record.GetProperty("examples").EnumerateArray().Select(e => e.GetProperty("status").GetString()));
        Assert.False(File.Exists(Path.Combine(w.Root, ".varar", "varar", "l.md.json")), "a group run must not overwrite the full run's result");
    }

    [Fact]
    public void WithoutAGroupEveryExampleRunsAndTheFactorySeesNone()
    {
        using var w = new TempWorkspace(Oath);
        LevelSteps.Seen.Clear();

        var results = w.RunAll(null);

        Assert.All(results, r => Assert.Equal(TestOutcome.Passed, r.Outcome));
        Assert.Equal(["(none)", "(none)"], LevelSteps.Seen);
        Assert.False(w.RunResult(null).TryGetProperty("group", out _));
    }

    [Fact]
    public void AnUnknownGroupFailsTheRunBeforeAnyExampleRuns()
    {
        using var w = new TempWorkspace(Oath);
        LevelSteps.Seen.Clear();

        var result = Assert.Single(w.RunAll("nope"));

        Assert.Equal(TestOutcome.Failed, result.Outcome);
        Assert.Equal(
            "VARAR_GROUP=nope names no group in varar.config.json (declared: gone, listed, smoke)",
            result.ErrorMessage);
        Assert.Empty(LevelSteps.Seen);
        Assert.False(Directory.Exists(Path.Combine(w.Root, ".varar")));
    }

    [Fact]
    public void AMissingSelectionFileFailsTheRun()
    {
        using var w = new TempWorkspace(Oath);

        var result = Assert.Single(w.RunAll("gone"));

        Assert.Equal(TestOutcome.Failed, result.Outcome);
        Assert.Equal("gone.select: the selection file of group \"gone\" does not exist", result.ErrorMessage);
    }

    [Fact]
    public void ASelectionFileLineNamingNoOathFailsTheRun()
    {
        using var w = new TempWorkspace(Oath, "varar/l.md\nvarar/elsewhere.md\n");

        var result = Assert.Single(w.RunAll("listed"));

        Assert.Equal(TestOutcome.Failed, result.Outcome);
        Assert.Equal("listed.select:2: no example is in varar/elsewhere.md", result.ErrorMessage);
    }

    [Fact]
    public void ASelectionFileLineOfThisOathThatSelectsNothingFailsTheOath()
    {
        using var w = new TempWorkspace(Oath, "# a comment\nvarar/l.md\tno-such-key\n");

        var results = w.RunAll("listed");

        var selection = Assert.Single(results, r => r.TestCase.DisplayName == "varar:selection");
        Assert.Equal(TestOutcome.Failed, selection.Outcome);
        Assert.Equal("listed.select:2: no example in varar/l.md has the key \"no-such-key\"", selection.ErrorMessage);
        Assert.All(results.Remove(selection), r => Assert.Equal(TestOutcome.Skipped, r.Outcome));
    }

    [Fact]
    public void ASelectionFileSelectsAWholeOath()
    {
        using var w = new TempWorkspace(Oath, "varar/l.md\n");

        Assert.All(w.RunAll("listed"), r => Assert.Equal(TestOutcome.Passed, r.Outcome));
    }

    [Fact]
    public void TheGroupComesFromVararGroupUnsetOrEmptyMeaningNone()
    {
        Assert.Null(Group.FromEnv(_ => null));
        Assert.Null(Group.FromEnv(_ => string.Empty));
        Assert.Equal("smoke", Group.FromEnv(name => name == "VARAR_GROUP" ? "smoke" : null));
        Assert.Equal(
            "VARAR_GROUP=x names no group in varar.config.json (it declares no groups)",
            Group.UnknownGroupMessage("x", []));
    }

    [Fact]
    public void AGlobGroupSelectsOnlyDiscoveredOathsItsGlobsMatch()
    {
        var config = ConfigFile.Parse(
            """{ "docs": { "include": ["varar/**/*.md"], "exclude": [] }, "groups": { "fast": { "select": "glob", "include": ["varar/fast/**/*.md"], "exclude": ["varar/fast/slow.md"] } } }""",
            "varar.config.json");

        var selector = Group.Resolve("/nowhere", config, "fast", ["varar/fast/a.md", "varar/fast/slow.md", "varar/b.md"]);

        Assert.Equal(["varar/fast/a.md"], Assert.IsType<ResolvedSelector.Glob>(selector).OathPaths);
    }

    internal static class LevelSteps
    {
        public static readonly List<string> Seen = [];

        public static void Register(Steps s)
        {
            s.State(run =>
            {
                Seen.Add(run.Group ?? "(none)");
                return Value.Null;
            });
            s.Stimulus("The level is noted", state => state);
            s.Stimulus("The level is noted again", state => state);
        }
    }

    private sealed class TempWorkspace : IDisposable
    {
        public TempWorkspace(string oath, string? selection = null)
        {
            Directory.CreateDirectory(Path.Combine(Root, "varar"));
            File.WriteAllText(
                Path.Combine(Root, "varar.config.json"),
                $$"""{ "docs": { "include": ["varar/**/*.md"], "exclude": [] }, {{Groups}} }""");
            File.WriteAllText(Path.Combine(Root, "varar", "l.md"), oath);
            if (selection is not null)
            {
                File.WriteAllText(Path.Combine(Root, "listed.select"), selection);
            }

            Workspace = new VararAdapter.Workspace(
                Root, ConfigFile.Load(Root), Runner.Runner.LoadSteps(typeof(LevelSteps).Assembly));
        }

        public string Root { get; } =
            Path.Combine(Path.GetTempPath(), "varar-adapter-" + Guid.NewGuid().ToString("N"));

        private VararAdapter.Workspace Workspace { get; }

        public ImmutableArray<VsTestResult> RunAll(string? group)
        {
            var cases = VararAdapter.Discover("csharp-vstest.dll", _ => Workspace, null, group).ToList();
            var reporter = new RecordingReporter();
            VararAdapter.Run(cases, _ => Workspace, reporter, null, group);
            return reporter.Results;
        }

        public JsonElement RunResult(string? group) =>
            JsonDocument.Parse(File.ReadAllText(Results.ResultFilePath(Root, "varar/l.md", group))).RootElement;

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
