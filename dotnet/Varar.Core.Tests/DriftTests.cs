using System;
using System.Collections.Immutable;
using System.Linq;
using Varar.Core;
using Xunit;

namespace Varar.Core.Tests;

// Translated from drift.test.ts (the unit gate for the drift feature).
public class DriftTests
{
    private sealed class MemoryStore : IBaselineStore
    {
        public string? Contents;

        public MemoryStore(string? initial = null) => Contents = initial;

        public string? Read() => Contents;

        public void Write(string contents) => Contents = contents;
    }

    private static Registry Reg(bool withStep = true)
    {
        var r = Registry.Create();
        if (withStep)
        {
            r = Registry.AddStep(r, new StepInput("I withdraw {int}", "steps.cs", 1, (_, _) => null, StepKind.Stimulus));
        }

        return r;
    }

    private static Registry RomanReg(bool withStep = true)
    {
        var r = Registry.Create();
        if (withStep)
        {
            r = Registry.AddStep(r, new StepInput("a decimal and a roman number", "steps.cs", 1, (_, _) => null, StepKind.Sensor));
        }

        return r;
    }

    private static Registry DepositWithdrawReg(bool withDeposit = true)
    {
        var r = Registry.Create();
        if (withDeposit)
        {
            r = Registry.AddStep(r, new StepInput("I deposit {int}", "steps.cs", 1, (_, _) => null, StepKind.Stimulus));
        }

        r = Registry.AddStep(r, new StepInput("I withdraw {int}", "steps.cs", 2, (_, _) => null, StepKind.Stimulus));
        return r;
    }

    private static (string Name, int Line)[] Bare(ImmutableArray<Drift> drifts) =>
        drifts.Select(d => (d.Name, d.Line)).ToArray();

    private static ImmutableArray<Drift> DetectFor(string source, Registry baselineReg, Registry currentReg)
    {
        var doc = Parse.Run("w.md", source);
        var baseline = DriftDetection.DeriveOathBaseline(doc, Plan.Run(doc, baselineReg, Reference_.EmptyWorkspace()));
        return DriftDetection.DetectDrift(baseline, doc, Plan.Run(doc, currentReg, Reference_.EmptyWorkspace()));
    }

    [Fact]
    public void LiveExamplesRecordsOneEntryPerExampleProducingParagraph()
    {
        var doc = Parse.Run("w.md", "I withdraw 40.");
        var examples = DriftDetection.LiveExamples(doc, Plan.Run(doc, Reg(), Reference_.EmptyWorkspace()));
        Assert.Equal(["I withdraw 40"], examples);
    }

    [Fact]
    public void ANeverMatchedParagraphIsNotRecorded()
    {
        var doc = Parse.Run("w.md", "Just some prose.");
        Assert.Empty(DriftDetection.LiveExamples(doc, Plan.Run(doc, Reg(), Reference_.EmptyWorkspace())));
    }

    [Fact]
    public void DeriveOathBaselineRecordsTheLiveParagraphTextsAndNothingElse()
    {
        var doc = Parse.Run("w.md", "I withdraw 40.");
        var baseline = DriftDetection.DeriveOathBaseline(doc, Plan.Run(doc, Reg(), Reference_.EmptyWorkspace()));
        Assert.Equal(["I withdraw 40"], baseline.Paragraphs);
    }

    [Fact]
    public void NoBaselineMeansNoDrift()
    {
        var doc = Parse.Run("w.md", "I withdraw 40.");
        Assert.Empty(DriftDetection.DetectDrift(null, doc, Plan.Run(doc, Reg(), Reference_.EmptyWorkspace())));
    }

    [Fact]
    public void AnUnchangedOathHasNoDrift() =>
        Assert.Empty(DetectFor("I withdraw 40.", Reg(), Reg()));

    [Fact]
    public void ARenamedStepDefinitionDrifts() =>
        Assert.Equal(new[] { ("I withdraw 40", 1) }, Bare(DetectFor("I withdraw 40.", Reg(true), Reg(false))));

    [Fact]
    public void AnInPlaceTypoDrifts()
    {
        var beforeDoc = Parse.Run("w.md", "I withdraw 40.");
        var baseline = DriftDetection.DeriveOathBaseline(beforeDoc, Plan.Run(beforeDoc, Reg(), Reference_.EmptyWorkspace()));
        var afterDoc = Parse.Run("w.md", "I withdrraw 40.");
        var drift = DriftDetection.DetectDrift(baseline, afterDoc, Plan.Run(afterDoc, Reg(), Reference_.EmptyWorkspace()));
        Assert.Equal(new[] { ("I withdraw 40", 1) }, Bare(drift));
    }

    [Fact]
    public void ADeletedParagraphIsNotDrift()
    {
        var beforeDoc = Parse.Run("w.md", "I withdraw 40.");
        var baseline = DriftDetection.DeriveOathBaseline(beforeDoc, Plan.Run(beforeDoc, Reg(), Reference_.EmptyWorkspace()));
        var afterDoc = Parse.Run("w.md", string.Empty);
        Assert.Empty(DriftDetection.DetectDrift(baseline, afterDoc, Plan.Run(afterDoc, Reg(), Reference_.EmptyWorkspace())));
    }

    [Fact]
    public void ANewProseParagraphIsNotDrift()
    {
        var beforeDoc = Parse.Run("w.md", "I withdraw 40.");
        var baseline = DriftDetection.DeriveOathBaseline(beforeDoc, Plan.Run(beforeDoc, Reg(), Reference_.EmptyWorkspace()));
        var afterDoc = Parse.Run("w.md", "I withdraw 40.\n\nSome new narration.");
        Assert.Empty(DriftDetection.DetectDrift(baseline, afterDoc, Plan.Run(afterDoc, Reg(), Reference_.EmptyWorkspace())));
    }

    [Fact]
    public void MovingAnExampleNeverDrifts()
    {
        var beforeDoc = Parse.Run("w.md", "I withdraw 40.\n\nI withdraw 10.");
        var baseline = DriftDetection.DeriveOathBaseline(beforeDoc, Plan.Run(beforeDoc, Reg(), Reference_.EmptyWorkspace()));
        var afterDoc = Parse.Run("w.md", "I withdraw 10.\n\nI withdraw 40.");
        Assert.Empty(DriftDetection.DetectDrift(baseline, afterDoc, Plan.Run(afterDoc, Reg(), Reference_.EmptyWorkspace())));
    }

    [Fact]
    public void MovingAndRewordingAStillMatchingExampleDoesNotDrift()
    {
        var beforeDoc = Parse.Run("w.md", "I withdraw 40.\n\nI withdraw 10.");
        var baseline = DriftDetection.DeriveOathBaseline(beforeDoc, Plan.Run(beforeDoc, Reg(), Reference_.EmptyWorkspace()));
        var afterDoc = Parse.Run("w.md", "I withdraw 11.\n\nI withdraw 40.");
        Assert.Empty(DriftDetection.DetectDrift(baseline, afterDoc, Plan.Run(afterDoc, Reg(), Reference_.EmptyWorkspace())));
    }

    [Fact]
    public void MoveRewordAndProseOnOldLineDoesNotFalsePositive()
    {
        var beforeDoc = Parse.Run("w.md", "I withdraw 40.");
        var baseline = DriftDetection.DeriveOathBaseline(beforeDoc, Plan.Run(beforeDoc, Reg(), Reference_.EmptyWorkspace()));
        var afterDoc = Parse.Run("w.md", "Just some notes.\n\nI withdraw 41.");
        Assert.Empty(DriftDetection.DetectDrift(baseline, afterDoc, Plan.Run(afterDoc, Reg(), Reference_.EmptyWorkspace())));
    }

    [Fact]
    public void AParagraphRewrittenPastRecognitionIsNotDrift()
    {
        var beforeDoc = Parse.Run("w.md", "I withdraw 40.");
        var baseline = DriftDetection.DeriveOathBaseline(beforeDoc, Plan.Run(beforeDoc, Reg(), Reference_.EmptyWorkspace()));
        var afterDoc = Parse.Run("w.md", "The branch closed years ago.");
        Assert.Empty(DriftDetection.DetectDrift(baseline, afterDoc, Plan.Run(afterDoc, Reg(), Reference_.EmptyWorkspace())));
    }

    [Fact]
    public void AHeaderBoundTableRecordsItsBindingParagraphOnce()
    {
        const string source = "Each row gives a decimal and a roman number:\n\n| decimal | roman |\n| ------: | :---- |\n| 3 | III |\n| 9 | IX |\n";
        var doc = Parse.Run("r.md", source);
        var examples = DriftDetection.LiveExamples(doc, Plan.Run(doc, RomanReg(), Reference_.EmptyWorkspace()));
        Assert.Equal(["Each row gives a decimal and a roman number:"], examples);
    }

    [Fact]
    public void AHeaderBoundBindingParagraphThatStopsMatchingDrifts()
    {
        const string source = "Each row gives a decimal and a roman number:\n\n| decimal | roman |\n| ------: | :---- |\n| 3 | III |\n| 9 | IX |\n";
        var doc = Parse.Run("r.md", source);
        var baseline = DriftDetection.DeriveOathBaseline(doc, Plan.Run(doc, RomanReg(true), Reference_.EmptyWorkspace()));
        var drift = DriftDetection.DetectDrift(baseline, doc, Plan.Run(doc, RomanReg(false), Reference_.EmptyWorkspace()));
        Assert.Equal(new[] { ("Each row gives a decimal and a roman number:", 1) }, Bare(drift));
    }

    [Fact]
    public void ADriftCarriesTheDriftedParagraphSpan()
    {
        const string source = "Some prose first.\n\nI withdraw 40.";
        var doc = Parse.Run("w.md", source);
        var baseline = DriftDetection.DeriveOathBaseline(doc, Plan.Run(doc, Reg(true), Reference_.EmptyWorkspace()));
        var drift = DriftDetection.DetectDrift(baseline, doc, Plan.Run(doc, Reg(false), Reference_.EmptyWorkspace()))[0];
        Assert.Equal(3, drift.Line);
        Assert.Equal(3, drift.Span.StartLine);
        Assert.Equal("I withdraw 40.", source.Substring(drift.Span.StartOffset, drift.Span.EndOffset - drift.Span.StartOffset));
    }

    [Fact]
    public void DriftDiagnosticsProjectsOntoErrorSeverity()
    {
        var drifts = DetectFor("I withdraw 40.", Reg(true), Reg(false));
        var diags = DriftDetection.DriftDiagnostics(drifts);
        var diag = Assert.Single(diags);
        Assert.Equal(Severity.Error, diag.Severity);
        Assert.Equal(DiagnosticCode.Drift, diag.Code);
        Assert.Contains("I withdraw 40", diag.Message);
        Assert.Equal(1, diag.Span.StartLine);
    }

    [Fact]
    public void ReconcileDriftRecordsABaselineOnFirstRunAndReportsNoDrift()
    {
        const string source = "I withdraw 40.";
        var doc = Parse.Run("w.md", source);
        var store = new MemoryStore();
        var drifts = DriftDetection.ReconcileDrift(store, "w.md", doc, Plan.Run(doc, Reg(), Reference_.EmptyWorkspace()));
        Assert.Empty(drifts);
        var lockFile = DriftDetection.ParseLockFile(store.Contents ?? string.Empty);
        Assert.Equal(["I withdraw 40"], lockFile!.Oaths["w.md"].Paragraphs);
    }

    [Fact]
    public void ReconcileDriftReportsDriftAndPreservesTheBaseline()
    {
        const string source = "I withdraw 40.";
        var doc = Parse.Run("w.md", source);
        var store = new MemoryStore();
        DriftDetection.ReconcileDrift(store, "w.md", doc, Plan.Run(doc, Reg(true), Reference_.EmptyWorkspace()));
        var before = store.Contents;
        var drifts = DriftDetection.ReconcileDrift(store, "w.md", doc, Plan.Run(doc, Reg(false), Reference_.EmptyWorkspace()));
        Assert.Equal(new[] { ("I withdraw 40", 1) }, Bare(drifts));
        Assert.Equal(before, store.Contents); // baseline untouched while drift is unacknowledged
    }

    [Fact]
    public void ReconcileDriftInUpdateModeAcceptsDriftAndReRecords()
    {
        const string source = "I withdraw 40.";
        var doc = Parse.Run("w.md", source);
        var store = new MemoryStore();
        DriftDetection.ReconcileDrift(store, "w.md", doc, Plan.Run(doc, Reg(true), Reference_.EmptyWorkspace()));
        var drifts = DriftDetection.ReconcileDrift(store, "w.md", doc, Plan.Run(doc, Reg(false), Reference_.EmptyWorkspace()), update: true);
        Assert.Empty(drifts);
        Assert.Empty(DriftDetection.ParseLockFile(store.Contents ?? string.Empty)!.Oaths["w.md"].Paragraphs);
    }

    private static LockFile Lock(params (string Path, string[] Paragraphs)[] oaths) => new(
        3,
        oaths.ToImmutableDictionary(o => o.Path, o => new OathBaseline([.. o.Paragraphs]), StringComparer.Ordinal));

    // Records compare ImmutableArray by reference, so compare the lock's content explicitly.
    private static void AssertLock(LockFile expected, LockFile? actual)
    {
        Assert.NotNull(actual);
        Assert.Equal(expected.Version, actual!.Version);
        Assert.Equal(
            expected.Oaths.Keys.OrderBy(k => k, StringComparer.Ordinal),
            actual.Oaths.Keys.OrderBy(k => k, StringComparer.Ordinal));
        foreach (var (path, oath) in expected.Oaths)
        {
            Assert.Equal(oath.Paragraphs, actual.Oaths[path].Paragraphs);
        }
    }

    [Fact]
    public void ParseLockFileRoundTripsAValidLock()
    {
        var lockFile = Lock(
            ("library.md", ["I check out", "I return it", "I check out"]),
            ("consumed.md", []));
        AssertLock(lockFile, DriftDetection.ParseLockFile(DriftDetection.StringifyLockFile(lockFile)));
    }

    [Fact]
    public void StringifyLockFileWritesOneParagraphPerLinePathsSortedABarePathForNone()
    {
        var lockFile = Lock(("zebra.md", ["I stripe", "I gallop"]), ("alpha.md", []));
        Assert.Equal(
            $"{DriftDetection.LockHeader}\nalpha.md\nzebra.md\tI stripe\nzebra.md\tI gallop\n",
            DriftDetection.StringifyLockFile(lockFile));
    }

    [Fact]
    public void ParseLockFileIgnoresBlankAndCommentLinesAndCrlf()
    {
        var text = $"{DriftDetection.LockHeader}\r\n\r\n# a note\r\nw.md\tI withdraw 40\r\n";
        AssertLock(Lock(("w.md", ["I withdraw 40"])), DriftDetection.ParseLockFile(text));
    }

    // ADR 0017: a version 2 varar.lock.json still reads while a project migrates. Only the names
    // survive; sourceHash was never read and line only broke ties.
    [Fact]
    public void ParseLockFileReadsAVersion2LockJsonAsParagraphTexts()
    {
        const string legacy = """{"version":2,"oaths":{"w.md":{"sourceHash":"fnv1a:1a2b3c4d","examples":[{"name":"I withdraw 40","line":1},{"name":"I withdraw 10","line":3}]}}}""";
        AssertLock(Lock(("w.md", ["I withdraw 40", "I withdraw 10"])), DriftDetection.ParseLockFile(legacy));
    }

    // Without `line`, repeated paragraphs pair up by occurrence: the k-th repeat in the lock is the
    // k-th equally similar paragraph in the document, so each drifts at its own place.
    [Fact]
    public void RepeatedParagraphsThatStopMatchingEachDriftAtTheirOwnOccurrence()
    {
        const string source = "I withdraw 40.\n\n---\n\nI withdraw 40.\n\n---\n\nI withdraw 40.";
        var doc = Parse.Run("w.md", source);
        var baseline = DriftDetection.DeriveOathBaseline(doc, Plan.Run(doc, Reg(true), Reference_.EmptyWorkspace()));
        Assert.Equal(["I withdraw 40", "I withdraw 40", "I withdraw 40"], baseline.Paragraphs);
        var drift = DriftDetection.DetectDrift(baseline, doc, Plan.Run(doc, Reg(false), Reference_.EmptyWorkspace()));
        Assert.Equal(new[] { ("I withdraw 40", 1), ("I withdraw 40", 5), ("I withdraw 40", 9) }, Bare(drift));
    }

    [Fact]
    public void ALockListingAParagraphMoreOftenThanTheDocumentReusesTheLastCopy()
    {
        var doc = Parse.Run("w.md", "I withdraw 40.");
        var baseline = new OathBaseline(["I withdraw 40", "I withdraw 40"]);
        var drift = DriftDetection.DetectDrift(baseline, doc, Plan.Run(doc, Reg(false), Reference_.EmptyWorkspace()));
        Assert.Equal(new[] { ("I withdraw 40", 1), ("I withdraw 40", 1) }, Bare(drift));
    }

    // ---- Merged examples keep per-paragraph drift granularity (ADR 0012, ADR 0022) ----

    [Fact]
    public void TwoListItemsThatMergeIntoOneExampleAreEachRecordedAsALiveBaselineEntry()
    {
        const string source = "- I deposit 100.\n- I withdraw 40.";
        var doc = Parse.Run("w.md", source);
        var plan = Plan.Run(doc, DepositWithdrawReg(), Reference_.EmptyWorkspace());

        // One planned example (the two items merged), but two live entries.
        Assert.Single(plan.Examples);
        Assert.Equal(["I deposit 100", "I withdraw 40"], DriftDetection.LiveExamples(doc, plan));
    }

    // ADR 0022: the baseline lists paragraphs, not examples, so it is the same whether two
    // paragraphs are one example or two.
    [Fact]
    public void TwoParagraphsThatAreTwoExamplesLeaveTheSameBaselineAsWhenTheyWereOne()
    {
        const string source = "I deposit 100.\n\nI withdraw 40.";
        var doc = Parse.Run("w.md", source);
        var plan = Plan.Run(doc, DepositWithdrawReg(), Reference_.EmptyWorkspace());
        Assert.Equal(2, plan.Examples.Length);
        Assert.Equal(["I deposit 100", "I withdraw 40"], DriftDetection.LiveExamples(doc, plan));
        var merged = new OathBaseline(["I deposit 100", "I withdraw 40"]);
        Assert.Empty(DriftDetection.DetectDrift(merged, doc, plan));
        Assert.Empty(DriftDetection.NewExamples(merged, doc, plan));
    }

    [Fact]
    public void DeletingOneStepDefOfAMergedExampleDriftsOnlyTheNowProseParagraph()
    {
        const string source = "I deposit 100.\n\nI withdraw 40.";
        var doc = Parse.Run("w.md", source);
        var baseline = DriftDetection.DeriveOathBaseline(doc, Plan.Run(doc, DepositWithdrawReg(true), Reference_.EmptyWorkspace()));

        // The deposit step is gone: its paragraph becomes prose, splitting the example. The withdraw
        // paragraph is still live; the deposit one drifts.
        var drift = DriftDetection.DetectDrift(baseline, doc, Plan.Run(doc, DepositWithdrawReg(false), Reference_.EmptyWorkspace()));
        Assert.Equal(new[] { ("I deposit 100", 1) }, Bare(drift));
    }

    [Fact]
    public void ParseLockFileRejectsMalformedInput()
    {
        Assert.Null(DriftDetection.ParseLockFile("not a lock"));
        Assert.Null(DriftDetection.ParseLockFile("w.md\tI withdraw 40\n")); // no header
        Assert.Null(DriftDetection.ParseLockFile($"{DriftDetection.LockHeader}\n\tI withdraw 40\n")); // no path
        Assert.Null(DriftDetection.ParseLockFile("{}")); // JSON, but not a version 2 lock
        Assert.Null(DriftDetection.ParseLockFile("{\"version\":1,\"specs\":{}}")); // old version-1 format
    }

    // ---- Pruning baselines for oaths that no longer exist (#70) ----

    // A lock carrying two oaths, one of which the docs globs no longer match — the
    // state a deleted or moved .md leaves behind.
    private static string LockWithStalePath()
    {
        const string source = "I withdraw 40.";
        var doc = Parse.Run("w.md", source);
        var baseline = DriftDetection.DeriveOathBaseline(doc, Plan.Run(doc, Reg(), Reference_.EmptyWorkspace()));
        return DriftDetection.StringifyLockFile(new LockFile(
            3,
            ImmutableDictionary<string, OathBaseline>.Empty
                .Add("varar/w.md", baseline)
                .Add("w.md", baseline)));
    }

    [Fact]
    public void PruneLockFileKeepsOnlyThePathsItIsGiven()
    {
        var lockFile = DriftDetection.ParseLockFile(LockWithStalePath())!;
        var pruned = DriftDetection.PruneLockFile(lockFile, ["varar/w.md"]);
        Assert.Equal(["varar/w.md"], pruned.Oaths.Keys.OrderBy(k => k, StringComparer.Ordinal));
    }

    [Fact]
    public void PruneReportsStalePathsWithoutUpdateAndDoesNotWrite()
    {
        var store = new MemoryStore(LockWithStalePath());
        var before = store.Contents;

        Assert.Equal(["w.md"], DriftDetection.PruneBaselines(store, ["varar/w.md"]));
        // Reporting is not deleting: nothing is removed behind the author's back.
        Assert.Equal(before, store.Contents);
    }

    [Fact]
    public void PruneDropsStalePathsUnderUpdate()
    {
        var store = new MemoryStore(LockWithStalePath());

        Assert.Equal(["w.md"], DriftDetection.PruneBaselines(store, ["varar/w.md"], update: true));
        var lockFile = DriftDetection.ParseLockFile(store.Contents!)!;
        Assert.Equal(["varar/w.md"], lockFile.Oaths.Keys);
    }

    [Fact]
    public void PruneLeavesALockWithNoStalePathsUntouched()
    {
        var store = new MemoryStore(LockWithStalePath());
        var before = store.Contents;

        Assert.Empty(DriftDetection.PruneBaselines(store, ["varar/w.md", "w.md"], update: true));
        // Byte-identical, not merely equivalent — an unnecessary rewrite would show
        // up as a spurious diff in every consumer's working tree.
        Assert.Equal(before, store.Contents);
    }

    [Fact]
    public void PruneIsANoOpWhenThereIsNoBaselineYet()
    {
        var store = new MemoryStore();
        Assert.Empty(DriftDetection.PruneBaselines(store, ["varar/w.md"], update: true));
        Assert.Null(store.Contents);
    }

    // ---- Consumed sections (ADR 0016) are neither live nor drifted (#117) -------

    private static Registry MarketReg(bool withBuy = true)
    {
        var r = Registry.AddStep(Registry.Create(), new StepInput("the market is open", "steps.cs", 1, (_, _) => null, StepKind.Stimulus));
        if (withBuy)
        {
            r = Registry.AddStep(r, new StepInput("I buy {int} shares", "steps.cs", 2, (_, _) => null, StepKind.Stimulus));
        }

        return r;
    }

    private const string Hoisted =
        "## The market\n\nNow the market is open.\n\n## Buying\n\n[The market](#the-market)\n\nI buy 3 shares.\n";

    [Fact]
    public void HoistingSetupIntoASameFileReferencedSectionIsNotDrift()
    {
        var beforeDoc = Parse.Run("m.md", "## Buying\n\nNow the market is open. I buy 3 shares.\n");
        var baseline = DriftDetection.DeriveOathBaseline(
            beforeDoc,
            Plan.Run(beforeDoc, MarketReg(), Reference_.BuildWorkspace([beforeDoc])));
        var doc = Parse.Run("m.md", Hoisted);
        // The old paragraph's closest match is now the consumed setup sentence: it still runs,
        // spliced in at the reference, so nothing drifted.
        Assert.Empty(DriftDetection.DetectDrift(baseline, doc, Plan.Run(doc, MarketReg(), Reference_.BuildWorkspace([doc]))));
    }

    [Fact]
    public void AConsumedSectionIsNotRecordedAsWhenTheWholeFileIsReferenced()
    {
        var doc = Parse.Run("m.md", Hoisted);
        var p = Plan.Run(doc, MarketReg(), Reference_.BuildWorkspace([doc]));
        Assert.Equal(["Now the market is open."], p.Consumed.Select(s => Hoisted[s.StartOffset..s.EndOffset]).ToArray());
        Assert.Equal(["[The market](#the-market)", "I buy 3 shares"], DriftDetection.LiveExamples(doc, p));
    }

    [Fact]
    public void AParagraphOutsideTheConsumedSectionStillDrifts()
    {
        var doc = Parse.Run("m.md", Hoisted);
        var baseline = DriftDetection.DeriveOathBaseline(doc, Plan.Run(doc, MarketReg(true), Reference_.BuildWorkspace([doc])));
        var drift = DriftDetection.DetectDrift(baseline, doc, Plan.Run(doc, MarketReg(false), Reference_.BuildWorkspace([doc])));
        Assert.Equal(new[] { ("I buy 3 shares", 9) }, Bare(drift));
    }

    // ---- New examples: the inverse of drift (#120) ------------------------------

    private static Registry SensorReg(string expression) =>
        Registry.AddStep(Registry.Create(), new StepInput(expression, "steps.cs", 1, (_, _) => null, StepKind.Sensor));

    private const string Capture =
        "A buyer pays once. When the payment is captured, each owner is due their share.\n\n" +
        "Maya pays, and the payment should be captured.\n";

    [Fact]
    public void ARenameThatTurnsExplanationIntoAnExampleReportsItAsNew()
    {
        var doc = Parse.Run("t.md", Capture);
        var before = SensorReg("the payment should be captured");
        var baseline = DriftDetection.DeriveOathBaseline(doc, Plan.Run(doc, before, Reference_.EmptyWorkspace()));
        Assert.Equal(["Maya pays, and the payment should be captured"], baseline.Paragraphs);
        // Renamed to read as a claim. The example itself no longer matches (that is drift), and the
        // intro paragraph now does — nobody edited it.
        var after = SensorReg("the payment is captured");
        Assert.Equal(
            [new NewExample("A buyer pays once. When the payment is captured, each owner is due their share", 1)],
            DriftDetection.NewExamples(baseline, doc, Plan.Run(doc, after, Reference_.EmptyWorkspace())));
    }

    [Fact]
    public void AnExampleTheBaselineAlreadyKnowsEvenRewordedIsNotNew()
    {
        var doc = Parse.Run("w.md", "I withdraw 40.");
        var baseline = new OathBaseline(["I withdraw 41"]);
        Assert.Empty(DriftDetection.NewExamples(baseline, doc, Plan.Run(doc, Reg(), Reference_.EmptyWorkspace())));
    }

    [Fact]
    public void NothingIsNewOnAFirstRunWhenThereIsNoBaseline()
    {
        var doc = Parse.Run("w.md", "I withdraw 40.");
        Assert.Empty(DriftDetection.NewExamples(null, doc, Plan.Run(doc, Reg(), Reference_.EmptyWorkspace())));
    }

    [Fact]
    public void TheNewExampleNoticeNamesTheOathLineAndParagraph() =>
        Assert.Equal(
            "varar: varar/t.md:1 became an example: \"When the payment is captured\" — if that sentence is explanation, reword it so it matches no step",
            DriftDetection.NewExampleNotice("varar/t.md", new NewExample("When the payment is captured", 1)));

    [Fact]
    public void ReconcileDriftReportsNewExamplesOnlyWhenItRewritesTheBaseline()
    {
        var doc = Parse.Run("t.md", Capture);
        var store = new MemoryStore();
        var seen = new System.Collections.Generic.List<NewExample>();
        DriftDetection.ReconcileDrift(store, "t.md", doc, Plan.Run(doc, SensorReg("the payment should be captured"), Reference_.EmptyWorkspace()), onNewExample: seen.Add);
        Assert.Empty(seen); // first run: no baseline, nothing is new

        // Drift stands, so the baseline is not rewritten and nothing is reported.
        var renamed = Plan.Run(doc, SensorReg("the payment is captured"), Reference_.EmptyWorkspace());
        DriftDetection.ReconcileDrift(store, "t.md", doc, renamed, onNewExample: seen.Add);
        Assert.Empty(seen);

        // Accepted with update: the baseline is rewritten and the intro is reported.
        DriftDetection.ReconcileDrift(store, "t.md", doc, renamed, update: true, onNewExample: seen.Add);
        Assert.Equal([1], seen.Select(e => e.Line));
    }
}
