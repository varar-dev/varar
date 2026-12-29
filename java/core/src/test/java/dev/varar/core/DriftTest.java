package dev.varar.core;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** Translated from {@code typescript/packages/core/tests/drift.test.ts} + hash.test.ts vectors. */
class DriftTest {

    private static final Object NOOP_HANDLER = (Runnable) () -> {};

    private static Registry reg(boolean withStep) {
        Registry r = Registry.createRegistry();
        if (withStep) {
            r = Registry.addStep(r, "I withdraw {int}", "steps.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        }
        return r;
    }

    private static Registry romanReg(boolean withStep) {
        Registry r = Registry.createRegistry();
        if (withStep) {
            r = Registry.addStep(r, "a decimal and a roman number", "steps.ts", 1, NOOP_HANDLER, StepKind.SENSOR);
        }
        return r;
    }

    private static Plan.ExecutionPlan planOf(String source, Registry r) {
        return Plan.plan(Parse.parse("w.md", source), r, Reference.emptyWorkspace());
    }

    private static List<String> bare(List<Drift.Drifted> drifts) {
        List<String> out = new ArrayList<>();
        for (Drift.Drifted d : drifts) out.add(d.name() + "@" + d.line());
        return out;
    }

    /** An in-memory BaselineStore. */
    private static final class MemoryStore implements Drift.BaselineStore {
        String contents;

        @Override
        public String read() {
            return contents;
        }

        @Override
        public void write(String c) {
            contents = c;
        }
    }

    @Test
    void hashMatchesTheTypescriptVectors() {
        assertEquals("fnv1a:4f9f2cab", Hash.hashSource("hello"));
        assertEquals("fnv1a:1a47e90b", Hash.hashSource("abc"));
        assertEquals("fnv1a:4eace75e", Hash.hashSource("# Title\n"));
    }

    @Test
    void liveExamplesRecordsOneEntryPerExampleProducingParagraph() {
        Ast.Doc doc = Parse.parse("w.md", "I withdraw 40.");
        assertEquals(List.of("I withdraw 40"), Drift.liveExamples(doc, planOf("I withdraw 40.", reg(true))));
    }

    @Test
    void deriveOathBaselineRecordsTheLiveParagraphTextsAndNothingElse() {
        String source = "I withdraw 40.";
        Ast.Doc doc = Parse.parse("w.md", source);
        Drift.OathBaseline baseline = Drift.deriveOathBaseline(doc, planOf(source, reg(true)));
        assertEquals(new Drift.OathBaseline(List.of("I withdraw 40")), baseline);
    }

    @Test
    void noBaselineMeansNoDrift() {
        Ast.Doc doc = Parse.parse("w.md", "I withdraw 40.");
        assertTrue(Drift.detectDrift(null, doc, planOf("I withdraw 40.", reg(true)))
                .isEmpty());
    }

    @Test
    void aRenamedStepDrifts() {
        String source = "I withdraw 40.";
        Ast.Doc doc = Parse.parse("w.md", source);
        Drift.OathBaseline baseline = Drift.deriveOathBaseline(doc, planOf(source, reg(true)));
        assertEquals(List.of("I withdraw 40@1"), bare(Drift.detectDrift(baseline, doc, planOf(source, reg(false)))));
    }

    @Test
    void anInPlaceTypoDrifts() {
        String before = "I withdraw 40.";
        Drift.OathBaseline baseline = Drift.deriveOathBaseline(Parse.parse("w.md", before), planOf(before, reg(true)));
        String after = "I withdrraw 40.";
        Ast.Doc afterDoc = Parse.parse("w.md", after);
        assertEquals(List.of("I withdraw 40@1"), bare(Drift.detectDrift(baseline, afterDoc, planOf(after, reg(true)))));
    }

    @Test
    void aDeletedParagraphIsNotDrift() {
        String before = "I withdraw 40.";
        Drift.OathBaseline baseline = Drift.deriveOathBaseline(Parse.parse("w.md", before), planOf(before, reg(true)));
        Ast.Doc afterDoc = Parse.parse("w.md", "");
        assertTrue(Drift.detectDrift(baseline, afterDoc, planOf("", reg(true))).isEmpty());
    }

    @Test
    void movingAndRewordingAStillMatchingExampleDoesNotDrift() {
        String before = "I withdraw 40.\n\nI withdraw 10.";
        Drift.OathBaseline baseline = Drift.deriveOathBaseline(Parse.parse("w.md", before), planOf(before, reg(true)));
        String after = "I withdraw 11.\n\nI withdraw 40.";
        assertTrue(Drift.detectDrift(baseline, Parse.parse("w.md", after), planOf(after, reg(true)))
                .isEmpty());
    }

    @Test
    void moveRewordProseOnOldLineDoesNotFalsePositive() {
        String before = "I withdraw 40.";
        Drift.OathBaseline baseline = Drift.deriveOathBaseline(Parse.parse("w.md", before), planOf(before, reg(true)));
        String after = "Just some notes.\n\nI withdraw 41.";
        assertTrue(Drift.detectDrift(baseline, Parse.parse("w.md", after), planOf(after, reg(true)))
                .isEmpty());
    }

    @Test
    void aParagraphRewrittenPastRecognitionIsNotDrift() {
        String before = "I withdraw 40.";
        Drift.OathBaseline baseline = Drift.deriveOathBaseline(Parse.parse("w.md", before), planOf(before, reg(true)));
        String after = "The branch closed years ago.";
        assertTrue(Drift.detectDrift(baseline, Parse.parse("w.md", after), planOf(after, reg(true)))
                .isEmpty());
    }

    private static final String ROMAN =
            "Each row gives a decimal and a roman number:\n\n| decimal | roman |\n| ------: | :---- |\n| 3 | III |\n| 9 | IX |\n";

    @Test
    void headerBoundTableRecordsItsBindingParagraphOnce() {
        Ast.Doc doc = Parse.parse("r.md", ROMAN);
        assertEquals(
                List.of("Each row gives a decimal and a roman number:"),
                Drift.liveExamples(doc, Plan.plan(doc, romanReg(true), Reference.emptyWorkspace())));
    }

    @Test
    void aHeaderBoundBindingParagraphThatStopsMatchingDrifts() {
        Ast.Doc doc = Parse.parse("r.md", ROMAN);
        Drift.OathBaseline baseline =
                Drift.deriveOathBaseline(doc, Plan.plan(doc, romanReg(true), Reference.emptyWorkspace()));
        assertEquals(
                List.of("Each row gives a decimal and a roman number:@1"),
                bare(Drift.detectDrift(baseline, doc, Plan.plan(doc, romanReg(false), Reference.emptyWorkspace()))));
    }

    @Test
    void reconcileRecordsThenReportsAndPreservesOnDrift() {
        String source = "I withdraw 40.";
        Ast.Doc doc = Parse.parse("w.md", source);
        MemoryStore store = new MemoryStore();
        assertTrue(Drift.reconcileDrift(store, "w.md", doc, planOf(source, reg(true)), false)
                .isEmpty());
        String beforeLock = store.contents;
        List<Drift.Drifted> drifts = Drift.reconcileDrift(store, "w.md", doc, planOf(source, reg(false)), false);
        assertEquals(List.of("I withdraw 40@1"), bare(drifts));
        assertEquals(beforeLock, store.contents); // preserved while unacknowledged
    }

    @Test
    void reconcileUpdateModeAcceptsDrift() {
        String source = "I withdraw 40.";
        Ast.Doc doc = Parse.parse("w.md", source);
        MemoryStore store = new MemoryStore();
        Drift.reconcileDrift(store, "w.md", doc, planOf(source, reg(true)), false);
        assertTrue(Drift.reconcileDrift(store, "w.md", doc, planOf(source, reg(false)), true)
                .isEmpty());
        Drift.LockFile lock = Drift.parseLockFile(store.contents);
        assertEquals(List.of(), lock.oaths().get("w.md").paragraphs());
    }

    @Test
    void reconcileRecordsABaselineOnTheFirstRun() {
        String source = "I withdraw 40.";
        Ast.Doc doc = Parse.parse("w.md", source);
        MemoryStore store = new MemoryStore();
        assertTrue(Drift.reconcileDrift(store, "w.md", doc, planOf(source, reg(true)), false)
                .isEmpty());
        assertEquals(
                List.of("I withdraw 40"),
                Drift.parseLockFile(store.contents).oaths().get("w.md").paragraphs());
    }

    @Test
    void parseRoundTripsAValidLock() {
        Map<String, Drift.OathBaseline> oaths = new LinkedHashMap<>();
        oaths.put("library.md", new Drift.OathBaseline(List.of("I check out", "I return it", "I check out")));
        oaths.put("consumed.md", new Drift.OathBaseline(List.of()));
        Drift.LockFile lock = new Drift.LockFile(3, oaths);
        assertEquals(lock, Drift.parseLockFile(Drift.stringifyLockFile(lock)));
    }

    @Test
    void stringifyWritesOneParagraphPerLinePathsSortedABarePathForNone() {
        Map<String, Drift.OathBaseline> oaths = new LinkedHashMap<>();
        oaths.put("zebra.md", new Drift.OathBaseline(List.of("I stripe", "I gallop")));
        oaths.put("alpha.md", new Drift.OathBaseline(List.of()));
        assertEquals(
                Drift.LOCK_HEADER + "\nalpha.md\nzebra.md\tI stripe\nzebra.md\tI gallop\n",
                Drift.stringifyLockFile(new Drift.LockFile(3, oaths)));
    }

    @Test
    void theLockHeaderIsExact() {
        assertEquals(
                "# varar.lock v3 \u2014 generated by Varar; commit it. See https://varar.dev/reference/examples/#drift-detection",
                Drift.LOCK_HEADER);
    }

    @Test
    void parseIgnoresBlankAndCommentLinesAndCrlf() {
        String text = Drift.LOCK_HEADER + "\r\n\r\n# a note\r\nw.md\tI withdraw 40\r\n";
        assertEquals(
                new Drift.LockFile(3, Map.of("w.md", new Drift.OathBaseline(List.of("I withdraw 40")))),
                Drift.parseLockFile(text));
    }

    @Test
    void parseRejectsMalformedInput() {
        assertNull(Drift.parseLockFile("not a lock"));
        assertNull(Drift.parseLockFile("w.md\tI withdraw 40\n")); // no header
        assertNull(Drift.parseLockFile(Drift.LOCK_HEADER + "\n\tI withdraw 40\n")); // no path
        assertNull(Drift.parseLockFile("{}")); // JSON, but not a version 2 lock
        assertNull(Drift.parseLockFile("{\"version\":1,\"specs\":{}}")); // old version-1 format
    }

    // ADR 0017: a version 2 varar.lock.json still reads while a project migrates. Only the names
    // survive; sourceHash was never read and line only broke ties.
    @Test
    void parseReadsAVersion2LockAsParagraphTexts() {
        String legacy = "{\"version\":2,\"oaths\":{\"w.md\":{\"sourceHash\":\"fnv1a:1a2b3c4d\","
                + "\"examples\":[{\"name\":\"I withdraw 40\",\"line\":1},{\"name\":\"I withdraw 10\",\"line\":3}]}}}";
        assertEquals(
                new Drift.LockFile(
                        3, Map.of("w.md", new Drift.OathBaseline(List.of("I withdraw 40", "I withdraw 10")))),
                Drift.parseLockFile(legacy));
    }

    // Without `line`, repeated paragraphs pair up by occurrence: the k-th repeat in the lock is the
    // k-th equally similar paragraph in the document, so each one drifts at its own place.
    @Test
    void repeatedParagraphsThatStopMatchingEachDriftAtTheirOwnOccurrence() {
        String source = "I withdraw 40.\n\n---\n\nI withdraw 40.\n\n---\n\nI withdraw 40.";
        Ast.Doc doc = Parse.parse("w.md", source);
        Drift.OathBaseline baseline = Drift.deriveOathBaseline(doc, planOf(source, reg(true)));
        assertEquals(List.of("I withdraw 40", "I withdraw 40", "I withdraw 40"), baseline.paragraphs());
        assertEquals(
                List.of("I withdraw 40@1", "I withdraw 40@5", "I withdraw 40@9"),
                bare(Drift.detectDrift(baseline, doc, planOf(source, reg(false)))));
    }

    @Test
    void aLockListingAParagraphMoreOftenThanTheDocumentReusesTheLastCopy() {
        String source = "I withdraw 40.";
        Ast.Doc doc = Parse.parse("w.md", source);
        Drift.OathBaseline baseline = new Drift.OathBaseline(List.of("I withdraw 40", "I withdraw 40"));
        assertEquals(
                List.of("I withdraw 40@1", "I withdraw 40@1"),
                bare(Drift.detectDrift(baseline, doc, planOf(source, reg(false)))));
    }

    @Test
    void driftMessageNamesTheParagraph() {
        Drift.Drifted d = new Drift.Drifted("I withdraw 40", 1, Span.spanFromOffsets("I withdraw 40.", 0, 13));
        assertTrue(Drift.message(d).contains("I withdraw 40"));
        assertFalse(Drift.message(d).isBlank());
    }

    // ---- Merged examples keep per-paragraph drift granularity (ADR 0012) -------

    private static Registry depositWithdrawReg(boolean withDeposit) {
        Registry r = Registry.createRegistry();
        if (withDeposit) {
            r = Registry.addStep(r, "I deposit {int}", "steps.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        }
        r = Registry.addStep(r, "I withdraw {int}", "steps.ts", 2, NOOP_HANDLER, StepKind.STIMULUS);
        return r;
    }

    @Test
    void twoListItemsThatMergeIntoOneExampleAreEachRecordedAsALiveBaselineEntry() {
        String source = "- I deposit 100.\n- I withdraw 40.";
        Ast.Doc doc = Parse.parse("w.md", source);
        Plan.ExecutionPlan plan = Plan.plan(doc, depositWithdrawReg(true), Reference.emptyWorkspace());
        // One planned example (the two items merged), but two live entries.
        assertEquals(1, plan.examples().size());
        assertEquals(List.of("I deposit 100", "I withdraw 40"), Drift.liveExamples(doc, plan));
    }

    // ADR 0022: the baseline lists paragraphs, not examples, so it is the same whether two
    // paragraphs are one example or two.
    @Test
    void twoParagraphsThatAreTwoExamplesLeaveTheSameBaselineAsWhenTheyWereOne() {
        String source = "I deposit 100.\n\nI withdraw 40.";
        Ast.Doc doc = Parse.parse("w.md", source);
        Plan.ExecutionPlan plan = Plan.plan(doc, depositWithdrawReg(true), Reference.emptyWorkspace());
        assertEquals(2, plan.examples().size());
        assertEquals(List.of("I deposit 100", "I withdraw 40"), Drift.liveExamples(doc, plan));
        Drift.OathBaseline merged = new Drift.OathBaseline(List.of("I deposit 100", "I withdraw 40"));
        assertEquals(List.of(), Drift.detectDrift(merged, doc, plan));
        assertEquals(List.of(), Drift.newExamples(merged, doc, plan));
    }

    @Test
    void deletingOneStepDefOfAMergedExampleDriftsOnlyTheNowProseParagraph() {
        String source = "I deposit 100.\n\nI withdraw 40.";
        Ast.Doc doc = Parse.parse("w.md", source);
        Drift.OathBaseline baseline =
                Drift.deriveOathBaseline(doc, Plan.plan(doc, depositWithdrawReg(true), Reference.emptyWorkspace()));
        // The deposit step is gone: its paragraph becomes prose, splitting the example. The
        // withdraw paragraph is still live; the deposit one drifts.
        List<Drift.Drifted> drift =
                Drift.detectDrift(baseline, doc, Plan.plan(doc, depositWithdrawReg(false), Reference.emptyWorkspace()));
        assertEquals(List.of("I deposit 100@1"), bare(drift));
    }

    // ---- Pruning baselines for oaths that no longer exist (issue #70) ----

    /**
     * A lock carrying two oaths, one of which the docs globs no longer match — the state a deleted
     * or moved .md leaves behind.
     */
    private static String lockWithStalePath() {
        String source = "I withdraw 40.";
        Ast.Doc doc = Parse.parse("w.md", source);
        Drift.OathBaseline baseline =
                Drift.deriveOathBaseline(doc, Plan.plan(doc, reg(true), Reference.emptyWorkspace()));
        return Drift.stringifyLockFile(new Drift.LockFile(3, Map.of("varar/w.md", baseline, "w.md", baseline)));
    }

    @Test
    void pruneLockFileKeepsOnlyThePathsItIsGiven() {
        Drift.LockFile lock = Drift.parseLockFile(lockWithStalePath());
        Drift.LockFile pruned = Drift.pruneLockFile(lock, List.of("varar/w.md"));
        assertEquals(List.of("varar/w.md"), new ArrayList<>(pruned.oaths().keySet()));
    }

    @Test
    void pruneReportsStalePathsWithoutUpdateAndDoesNotWrite() {
        MemoryStore store = new MemoryStore();
        store.contents = lockWithStalePath();
        String before = store.contents;

        assertEquals(List.of("w.md"), Drift.pruneBaselines(store, List.of("varar/w.md"), false));
        // Reporting is not deleting: nothing is removed behind the author's back.
        assertEquals(before, store.contents);
    }

    @Test
    void pruneDropsStalePathsUnderUpdate() {
        MemoryStore store = new MemoryStore();
        store.contents = lockWithStalePath();

        assertEquals(List.of("w.md"), Drift.pruneBaselines(store, List.of("varar/w.md"), true));
        assertEquals(
                List.of("varar/w.md"),
                new ArrayList<>(Drift.parseLockFile(store.contents).oaths().keySet()));
    }

    @Test
    void pruneLeavesALockWithNoStalePathsUntouched() {
        MemoryStore store = new MemoryStore();
        store.contents = lockWithStalePath();
        String before = store.contents;

        assertTrue(
                Drift.pruneBaselines(store, List.of("varar/w.md", "w.md"), true).isEmpty());
        // Byte-identical, not merely equivalent — an unnecessary rewrite would show up as a
        // spurious diff in every consumer's working tree.
        assertEquals(before, store.contents);
    }

    @Test
    void pruneIsANoOpWhenThereIsNoBaselineYet() {
        MemoryStore store = new MemoryStore();
        assertTrue(Drift.pruneBaselines(store, List.of("varar/w.md"), true).isEmpty());
        assertNull(store.contents);
    }

    // ---- Consumed sections (ADR 0016) are neither live nor drifted (#117) -----------------

    private static Registry marketReg(boolean withBuy) {
        Registry r = Registry.addStep(
                Registry.createRegistry(), "the market is open", "steps.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        if (withBuy) {
            r = Registry.addStep(r, "I buy {int} shares", "steps.ts", 2, NOOP_HANDLER, StepKind.STIMULUS);
        }
        return r;
    }

    private static final String HOISTED =
            "## The market\n\nNow the market is open.\n\n## Buying\n\n[The market](#the-market)\n\nI buy 3 shares.\n";

    private static Plan.ExecutionPlan planWithSelf(Ast.Doc doc, Registry r) {
        return Plan.plan(doc, r, Reference.buildWorkspace(List.of(doc)));
    }

    @Test
    void hoistingSetupIntoASameFileReferencedSectionIsNotDrift() {
        Ast.Doc beforeDoc = Parse.parse("m.md", "## Buying\n\nNow the market is open. I buy 3 shares.\n");
        Drift.OathBaseline baseline = Drift.deriveOathBaseline(beforeDoc, planWithSelf(beforeDoc, marketReg(true)));
        Ast.Doc doc = Parse.parse("m.md", HOISTED);
        // The old paragraph's closest match is now the consumed setup sentence: it still runs,
        // spliced in at the reference, so nothing drifted.
        assertEquals(List.of(), Drift.detectDrift(baseline, doc, planWithSelf(doc, marketReg(true))));
    }

    @Test
    void aConsumedSectionIsNotRecordedAsWhenTheWholeFileIsReferenced() {
        Ast.Doc doc = Parse.parse("m.md", HOISTED);
        Plan.ExecutionPlan p = planWithSelf(doc, marketReg(true));
        List<String> consumed = new ArrayList<>();
        for (Span s : p.consumed()) consumed.add(HOISTED.substring(s.startOffset(), s.endOffset()));
        assertEquals(List.of("Now the market is open."), consumed);
        assertEquals(List.of("[The market](#the-market)", "I buy 3 shares"), Drift.liveExamples(doc, p));
    }

    @Test
    void aParagraphOutsideTheConsumedSectionStillDrifts() {
        Ast.Doc doc = Parse.parse("m.md", HOISTED);
        Drift.OathBaseline baseline = Drift.deriveOathBaseline(doc, planWithSelf(doc, marketReg(true)));
        List<Drift.Drifted> drift = Drift.detectDrift(baseline, doc, planWithSelf(doc, marketReg(false)));
        assertEquals(List.of("I buy 3 shares@9"), bare(drift));
    }

    // ---- New examples: the inverse of drift (#120) ----------------------------------------

    private static Registry sensorReg(String expression) {
        return Registry.addStep(Registry.createRegistry(), expression, "steps.ts", 1, NOOP_HANDLER, StepKind.SENSOR);
    }

    private static final String CAPTURE =
            "A buyer pays once. When the payment is captured, each owner is due their share.\n\n"
                    + "Maya pays, and the payment should be captured.\n";

    @Test
    void aRenameThatTurnsExplanationIntoAnExampleReportsItAsNew() {
        Ast.Doc doc = Parse.parse("t.md", CAPTURE);
        Registry before = sensorReg("the payment should be captured");
        Drift.OathBaseline baseline = Drift.deriveOathBaseline(doc, Plan.plan(doc, before, Reference.emptyWorkspace()));
        assertEquals(List.of("Maya pays, and the payment should be captured"), baseline.paragraphs());
        // Renamed to read as a claim. The example itself no longer matches (that is drift), and the
        // intro paragraph now does — nobody edited it.
        Registry after = sensorReg("the payment is captured");
        assertEquals(
                List.of(new Drift.NewExample(
                        "A buyer pays once. When the payment is captured, each owner is due their share", 1)),
                Drift.newExamples(baseline, doc, Plan.plan(doc, after, Reference.emptyWorkspace())));
    }

    @Test
    void anExampleTheBaselineAlreadyKnowsEvenRewordedIsNotNew() {
        Ast.Doc doc = Parse.parse("w.md", "I withdraw 40.");
        Drift.OathBaseline baseline = new Drift.OathBaseline(List.of("I withdraw 41"));
        assertEquals(List.of(), Drift.newExamples(baseline, doc, planOf("I withdraw 40.", reg(true))));
    }

    @Test
    void nothingIsNewOnAFirstRunWhenThereIsNoBaseline() {
        Ast.Doc doc = Parse.parse("w.md", "I withdraw 40.");
        assertEquals(List.of(), Drift.newExamples(null, doc, planOf("I withdraw 40.", reg(true))));
    }

    @Test
    void theNewExampleNoticeNamesTheOathLineAndParagraph() {
        assertEquals(
                "varar: varar/t.md:1 became an example: \"When the payment is captured\" \u2014 if that sentence is explanation, reword it so it matches no step",
                Drift.newExampleNotice("varar/t.md", new Drift.NewExample("When the payment is captured", 1)));
    }

    @Test
    void reconcileReportsNewExamplesOnlyWhenItRewritesTheBaseline() {
        MemoryStore store = new MemoryStore();
        Ast.Doc doc = Parse.parse("t.md", CAPTURE);
        Registry before = sensorReg("the payment should be captured");
        Registry after = sensorReg("the payment is captured");
        Drift.reconcile(store, "t.md", doc, Plan.plan(doc, before, Reference.emptyWorkspace()), false);
        // The rename drifts the old example: no rewrite, so nothing is reported yet.
        Drift.Reconciliation gated =
                Drift.reconcile(store, "t.md", doc, Plan.plan(doc, after, Reference.emptyWorkspace()), false);
        assertEquals(1, gated.drifts().size());
        assertEquals(List.of(), gated.newExamples());
        // Accepting it rewrites the baseline — and that is when the new example is reported.
        Drift.Reconciliation accepted =
                Drift.reconcile(store, "t.md", doc, Plan.plan(doc, after, Reference.emptyWorkspace()), true);
        assertEquals(List.of(), accepted.drifts());
        assertEquals(
                List.of(new Drift.NewExample(
                        "A buyer pays once. When the payment is captured, each owner is due their share", 1)),
                accepted.newExamples());
    }
}
