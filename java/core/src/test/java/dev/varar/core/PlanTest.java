package dev.varar.core;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/** Translated from {@code typescript/packages/core/tests/plan.test.ts}. */
class PlanTest {

    private static final Object NOOP_HANDLER = (Runnable) () -> {};

    /** For a test about something else, whose example has no sensor. */
    private static final Map<String, Diagnostics.DiagnosticLevel> NO_SENSOR_CHECK =
            Map.of(Diagnostics.EXAMPLE_WITHOUT_SENSOR, Diagnostics.DiagnosticLevel.OFF);

    private static Registry reg() {
        Registry r = Registry.createRegistry();
        r = Registry.addStep(r, "I have {int} in my account", "steps.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        r = Registry.addStep(r, "I withdraw {int}", "steps.ts", 2, NOOP_HANDLER, StepKind.STIMULUS);
        r = Registry.addStep(r, "I should have {int} left", "steps.ts", 3, NOOP_HANDLER, StepKind.STIMULUS);
        return r;
    }

    @Test
    void planProducesAPlannedExampleWithStepsInDocumentOrder() {
        // The whole paragraph becomes the example key (trailing terminator stripped), even when
        // only parts of it match steps. Its only heading names it (ADR 0017).
        String source =
                "# Withdrawing\n\nGiven I have 100 in my account. When I withdraw 40. Then I should" + " have 60 left.";
        Ast.Doc doc = Parse.parse("w.md", source);
        Plan.ExecutionPlan result = Plan.plan(doc, reg(), Reference.emptyWorkspace(), NO_SENSOR_CHECK);
        assertEquals(0, result.diagnostics().size());
        assertEquals(1, result.examples().size());
        Plan.PlannedExample ex = result.examples().get(0);
        assertEquals("Given I have 100 in my account. When I withdraw 40. Then I should have 60 left", ex.key());
        assertEquals("Withdrawing", ex.name());
        assertEquals(List.of("Withdrawing"), ex.scopeStack());
        assertEquals(
                List.of("I have 100 in my account", "I withdraw 40", "I should have 60 left"),
                ex.steps().stream().map(Plan.PlannedStep::text).toList());
        assertEquals(List.of(100), ex.steps().get(0).args());
    }

    @Test
    void theExampleKeyIsTheEntireParagraphEvenWhenOnlyPartOfItMatchesSteps() {
        String source = "It was a dark night. I withdraw 40. Nobody was watching.";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("w.md", source), reg(), Reference.emptyWorkspace());
        assertEquals(1, result.examples().size());
        assertEquals(
                "It was a dark night. I withdraw 40. Nobody was watching",
                result.examples().get(0).key());
        // With no heading, the name is the key's first sentence.
        assertEquals("It was a dark night", result.examples().get(0).name());
    }

    @Test
    void hardLineBreaksInsideTheParagraphCollapseToSingleSpacesInTheKey() {
        String source = "I withdraw 40.\nI should have 60 left.";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("w.md", source), reg(), Reference.emptyWorkspace());
        assertEquals(
                "I withdraw 40. I should have 60 left", result.examples().get(0).key());
    }

    // ---- Names (ADR 0017) -------------------------------------------------------

    private static List<String> names(String source) {
        return Plan.plan(Parse.parse("w.md", source), reg(), Reference.emptyWorkspace()).examples().stream()
                .map(Plan.PlannedExample::name)
                .toList();
    }

    @Test
    void anExampleAloneUnderItsHeadingIsNamedByTheHeading() {
        assertEquals(List.of("Withdrawing"), names("# Bank\n\n## Withdrawing\n\nI withdraw 40."));
    }

    @Test
    void examplesSharingAHeadingAreNamedHeadingThenFirstSentence() {
        assertEquals(
                List.of("Withdrawing \u203a I withdraw 40", "Withdrawing \u203a I withdraw 10"),
                names("## Withdrawing\n\nI withdraw 40. I should have 60 left.\n\n---\n\nI withdraw 10."));
    }

    @Test
    void namesThatAreStillEqualAreNumberedInDocumentOrder() {
        assertEquals(
                List.of(
                        "Twice \u203a I withdraw 40",
                        "Twice \u203a I withdraw 40 (2)",
                        "Twice \u203a I withdraw 40 (3)"),
                names("## Twice\n\nI withdraw 40.\n\n---\n\nI withdraw 40.\n\n---\n\nI withdraw 40."));
        assertEquals(List.of("I withdraw 40", "I withdraw 40 (2)"), names("I withdraw 40.\n\n---\n\nI withdraw 40."));
    }

    @Test
    void theSameHeadingTextUnderDifferentParentsSharesNoGroup() {
        // `Withdrawing` appears twice, under different parents: each is alone under its own chain,
        // so each is named by the heading, then numbered.
        assertEquals(
                List.of("Withdrawing", "Withdrawing (2)"),
                names("# Cash\n\n## Withdrawing\n\nI withdraw 40.\n\n# Card\n\n## Withdrawing\n\nI withdraw 10."));
    }

    @Test
    void planEmitsAnAmbiguousMatchDiagnosticAndProducesNoRunnableExample() {
        Registry r = Registry.createRegistry();
        r = Registry.addStep(r, "I have {int} cukes", "a.ts", 3, NOOP_HANDLER, StepKind.STIMULUS);
        r = Registry.addStep(r, "I have {int} {word}", "a.ts", 8, NOOP_HANDLER, StepKind.STIMULUS);
        Ast.Doc doc = Parse.parse("e.md", "# Ambig\n\nGiven I have 5 cukes");
        Plan.ExecutionPlan result = Plan.plan(doc, r, Reference.emptyWorkspace());
        assertEquals(1, result.diagnostics().size());
        assertEquals(
                Diagnostics.DiagnosticCode.AMBIGUOUS_MATCH,
                result.diagnostics().get(0).code());
        // An ambiguous candidate has no runnable step, so it is prose (a delimiter), not an
        // example — the diagnostic is the signal. See ADR 0012.
        assertEquals(0, result.examples().size());
    }

    @Test
    void planSkipsAnExampleHeadingWhoseBodyHasNoMatchesAndNoKeywordLedSentences() {
        String source = "# Just docs\n\nSome prose with no matches and no keywords.";
        Ast.Doc doc = Parse.parse("d.md", source);
        Plan.ExecutionPlan result = Plan.plan(doc, reg(), Reference.emptyWorkspace());
        assertEquals(0, result.examples().size());
        // Nothing is reported about the sentence; the only diagnostic is that the oath has no example.
        assertEquals(
                List.of(Diagnostics.DiagnosticCode.OATH_WITHOUT_EXAMPLES),
                result.diagnostics().stream().map(Diagnostics.Diagnostic::code).toList());
    }

    @Test
    void planMergesConsecutiveListItemsIntoOneExample() {
        Registry r = Registry.createRegistry();
        r = Registry.addStep(r, "I have {int} in my account", "s.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        r = Registry.addStep(r, "I withdraw {int}", "s.ts", 2, NOOP_HANDLER, StepKind.STIMULUS);
        // Two list items, no delimiter between them → one example, shared state (ADR 0022). A
        // bulleted scenario reads as Given/When/Then bullets.
        String source = "# Bullets\n\n- Given I have 100 in my account\n- When I withdraw 40";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("b.md", source), r, Reference.emptyWorkspace());
        assertEquals(1, result.examples().size());
        assertEquals(
                List.of("I have 100 in my account", "I withdraw 40"),
                result.examples().get(0).steps().stream()
                        .map(Plan.PlannedStep::text)
                        .toList());
    }

    @Test
    void planWalksBlockquoteContentAsStepBearing() {
        Registry r = Registry.createRegistry();
        r = Registry.addStep(r, "I have {int} in my account", "s.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        String source = "# Quote\n\n> Given I have 100 in my account";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("q.md", source), r, Reference.emptyWorkspace());
        assertEquals(1, result.examples().get(0).steps().size());
    }

    @Test
    void aMarkdownTableImmediatelyFollowingAStepBearingBlockAttachesAsDataTable() {
        Registry r = Registry.createRegistry();
        r = Registry.addStep(r, "these users exist", "s.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        String source = """
                # Users
                Given these users exist:

                | name | age |
                |------|-----|
                | Bob  | 30  |
                | Eve  | 25  |""";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("u.md", source), r, Reference.emptyWorkspace());
        Plan.PlannedStep step = result.examples().get(0).steps().get(0);
        assertEquals(List.of("name", "age"), step.dataTable().header().cells());
        assertEquals(2, step.dataTable().rows().size());
    }

    @Test
    void aTableNotImmediatelyAfterAStepBearingBlockDoesNotAttach() {
        Registry r = Registry.createRegistry();
        r = Registry.addStep(r, "these users exist", "s.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        // Paragraph between step and table
        String source = """
                # Mid
                Given these users exist:

                Some interrupting prose.

                | name | age |
                |------|-----|
                | Bob  | 30  |""";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("m.md", source), r, Reference.emptyWorkspace());
        Plan.PlannedStep step = result.examples().get(0).steps().get(0);
        assertNull(step.dataTable());
    }

    @Test
    void aFencedCodeBlockImmediatelyFollowingAStepBearingBlockAttachesAsDocString() {
        Registry r = Registry.createRegistry();
        r = Registry.addStep(r, "I send the payload", "s.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        String source = """
                # Payload
                When I send the payload:

                ```json
                { "action": "import" }
                ```""";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("p.md", source), r, Reference.emptyWorkspace());
        Plan.PlannedStep step = result.examples().get(0).steps().get(0);
        assertEquals("json", step.docString().info());
        assertEquals("{ \"action\": \"import\" }\n", step.docString().body());
    }

    @Test
    void aStepWithNoFollowingFenceHasNoDocString() {
        Registry r = Registry.createRegistry();
        r = Registry.addStep(r, "I send the payload", "s.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        Plan.ExecutionPlan result =
                Plan.plan(Parse.parse("p.md", "# P\nWhen I send the payload"), r, Reference.emptyWorkspace());
        assertNull(result.examples().get(0).steps().get(0).docString());
    }

    @Test
    void aKeywordLedSentenceWithNoMatchDoesNotProduceADiagnostic() {
        // Step-def generation is selection-driven only; we never infer that a keyword-led
        // sentence "should" have matched a step definition.
        Registry r = Registry.createRegistry();
        Ast.Doc doc = Parse.parse("m.md", "# Empty\n\nGiven I have 5 cukes in my belly.");
        Plan.ExecutionPlan result = Plan.plan(doc, r, Reference.emptyWorkspace());
        // Nothing is reported about the sentence; the only diagnostic is that the oath has no example.
        assertEquals(
                List.of(Diagnostics.DiagnosticCode.OATH_WITHOUT_EXAMPLES),
                result.diagnostics().stream().map(Diagnostics.Diagnostic::code).toList());
    }

    @Test
    void anUnmatchedSentenceWithoutAKeywordIsAlsoSilentlyTreatedAsProse() {
        Registry r = Registry.createRegistry();
        Ast.Doc doc = Parse.parse("p.md", "# Prose\n\nI have 5 cukes in my belly.");
        Plan.ExecutionPlan result = Plan.plan(doc, r, Reference.emptyWorkspace());
        // Nothing is reported about the sentence; the only diagnostic is that the oath has no example.
        assertEquals(
                List.of(Diagnostics.DiagnosticCode.OATH_WITHOUT_EXAMPLES),
                result.diagnostics().stream().map(Diagnostics.Diagnostic::code).toList());
    }

    @Test
    void aHeaderBoundTableExpandsIntoOneExamplePerRow() {
        Registry r = Registry.createRegistry();
        r = Registry.addStep(
                r, "each row lists the dice, the category and the score", "s.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        String source = """
                # Yahtzee

                each row lists the dice, the category and the score:

                | dice          | category   | score |
                | ------------- | ---------- | ----- |
                | 3, 3, 3, 4, 4 | full house | 17    |
                | 3, 3, 3, 3, 3 | Yahtzee    | 50    |""";
        Plan.ExecutionPlan result =
                Plan.plan(Parse.parse("y.md", source), r, Reference.emptyWorkspace(), NO_SENSOR_CHECK);
        assertEquals(0, result.diagnostics().size());
        // One example per data row (the header row is the binding, not an example).
        assertEquals(2, result.examples().size());
        Plan.PlannedExample first = result.examples().get(0);
        Plan.PlannedExample second = result.examples().get(1);
        // Each row example runs the matched step once, with the row object — keyed by header
        // cell, raw string values — as the trailing handler argument.
        assertEquals(1, first.steps().size());
        assertEquals(
                List.of(java.util.Map.of("dice", "3, 3, 3, 4, 4", "category", "full house", "score", "17")),
                first.steps().get(0).args());
        assertEquals(
                List.of(java.util.Map.of("dice", "3, 3, 3, 3, 3", "category", "Yahtzee", "score", "50")),
                second.steps().get(0).args());
        // The whole table is NOT also handed over in row mode.
        assertNull(first.steps().get(0).dataTable());
    }

    @Test
    void aTableWhoseParagraphNamesOnlySomeHeaderCellsKeepsWholeTableBehaviour() {
        Registry r = Registry.createRegistry();
        r = Registry.addStep(r, "these users exist", "s.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        // "these users exist" names neither `name` nor `age` — no row mode.
        String source = """
                # Users
                these users exist:

                | name | age |
                | ---- | --- |
                | Bob  | 30  |
                | Eve  | 25  |""";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("u.md", source), r, Reference.emptyWorkspace());
        assertEquals(1, result.examples().size());
        Plan.PlannedStep step = result.examples().get(0).steps().get(0);
        assertEquals(List.of("name", "age"), step.dataTable().header().cells());
        assertEquals(2, step.dataTable().rows().size());
    }

    @Test
    void headerBoundMatchingIsCaseSensitive() {
        Registry r = Registry.createRegistry();
        r = Registry.addStep(r, "each row lists the Dice and the Score", "s.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        // Headers are lower-case `dice`/`score`; the prose says `Dice`/`Score`.
        String source = """
                # Case
                each row lists the Dice and the Score:

                | dice      | score |
                | --------- | ----- |
                | 1,1,1,1,1 | 5     |""";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("c.md", source), r, Reference.emptyWorkspace());
        // No exact-case match → falls back to a single whole-table example.
        assertEquals(1, result.examples().size());
        assertEquals(
                1, result.examples().get(0).steps().get(0).dataTable().rows().size());
    }

    @Test
    void headerBoundRowsAreNamedByTheirCellsAndNestedUnderTheParagraph() {
        Registry r = Registry.createRegistry();
        r = Registry.addStep(
                r, "each row lists the dice, the category and the score", "s.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        String source = """
                # Yahtzee

                each row lists the dice, the category and the score:

                | dice          | category   | score |
                | ------------- | ---------- | ----- |
                | 3, 3, 3, 4, 4 | full house | 17    |
                | 3, 3, 3, 3, 3 | Yahtzee    | 50    |""";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("y.md", source), r, Reference.emptyWorkspace());
        assertEquals(
                List.of("3, 3, 3, 4, 4 / full house / 17", "3, 3, 3, 3, 3 / Yahtzee / 50"),
                result.examples().stream().map(Plan.PlannedExample::name).toList());
        for (Plan.PlannedExample ex : result.examples()) {
            assertEquals(List.of("Yahtzee", "each row lists the dice, the category and the score"), ex.scopeStack());
        }
        // Each row example maps to its own (distinct, ascending) source line.
        List<Integer> lines =
                result.examples().stream().map(e -> e.span().startLine()).toList();
        Set<Integer> distinct = new LinkedHashSet<>(lines);
        assertEquals(2, distinct.size());
        assertTrue(lines.get(0) < lines.get(1));
    }

    @Test
    void aTableNotAttachedToAStepIsAllowedNoDiagnostic() {
        // Tables are valid Markdown on their own. A table that happens not to follow a
        // step-bearing paragraph is just content, not a mistake.
        Registry r = Registry.createRegistry();
        r = Registry.addStep(r, "I have {int} cukes", "s.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        String source = """
                # Detached

                Given I have 5 cukes.

                Some interrupting prose paragraph.

                | name | age |
                |------|-----|
                | Bob  | 30  |""";
        Plan.ExecutionPlan result =
                Plan.plan(Parse.parse("o.md", source), r, Reference.emptyWorkspace(), NO_SENSOR_CHECK);
        assertEquals(0, result.diagnostics().size());
    }

    @Test
    void aHeaderBoundRowExampleCarriesRowChecks() {
        Registry r = Registry.createRegistry();
        r = Registry.addStep(
                r, "each row lists the dice, the category and the score", "s.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        String source = """
                # Yahtzee

                each row lists the dice, the category and the score:

                | dice          | category   | score |
                | ------------- | ---------- | ----- |
                | 3, 3, 3, 4, 4 | full house | 17    |""";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("y.md", source), r, Reference.emptyWorkspace());
        @SuppressWarnings("unchecked")
        List<CellDiff.RowCheck> checks =
                (List<CellDiff.RowCheck>) result.examples().get(0).rowChecks();
        if (checks == null) fail("no rowChecks");
        assertEquals(
                List.of("dice", "category", "score"),
                checks.stream().map(CellDiff.RowCheck::column).toList());
        assertEquals(
                List.of("3, 3, 3, 4, 4", "full house", "17"),
                checks.stream().map(CellDiff.RowCheck::value).toList());
        // The score cell span slices back to "17" in the source.
        CellDiff.RowCheck scoreCheck = checks.get(2);
        assertEquals(
                "17",
                source.substring(
                        scoreCheck.span().startOffset(), scoreCheck.span().endOffset()));
    }

    @Test
    void anErrorFenceMarksTheExampleExpectedOutcomeFailWithAMessageSubstring() {
        Registry r = Registry.addStep(
                Registry.createRegistry(), "I divide {int} by {int}", "s.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        String src = "# Division\n\nI divide 1 by 0.\n\n```error\ndivision by zero\n```\n";
        Plan.PlannedExample ex = Plan.plan(Parse.parse("e.md", src), r, Reference.emptyWorkspace())
                .examples()
                .get(0);
        assertEquals("fail", ex.expectedOutcome());
        assertEquals("division by zero", ex.expectedErrorMessage());
        // The error fence must NOT become a docString attachment on the step.
        assertNull(ex.steps().get(0).docString());
    }

    @Test
    void noErrorFenceLeavesExpectedOutcomeNull() {
        Registry r = Registry.addStep(
                Registry.createRegistry(), "I divide {int} by {int}", "s.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        Plan.PlannedExample ex = Plan.plan(
                        Parse.parse("e.md", "# Division\n\nI divide 1 by 1."), r, Reference.emptyWorkspace())
                .examples()
                .get(0);
        assertNull(ex.expectedOutcome());
    }

    @Test
    void anErrorFenceWithNoMatchingStepEmitsAnErrorFenceWithoutStepDiagnostic() {
        // The prose matches no step, so the expected-failure can never run.
        Registry r = Registry.addStep(
                Registry.createRegistry(), "I divide {int} by {int}", "s.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        String src = "# Nope\n\nThis prose matches nothing.\n\n```error\nboom\n```\n";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("e.md", src), r, Reference.emptyWorkspace());
        assertEquals(0, result.examples().size());
        assertEquals(1, result.diagnostics().size());
        assertEquals(
                Diagnostics.DiagnosticCode.ERROR_FENCE_WITHOUT_STEP,
                result.diagnostics().get(0).code());
    }

    @Test
    void anErrorFenceOnAnAmbiguousExampleEmitsBothDiagnostics() {
        Registry r = Registry.createRegistry();
        r = Registry.addStep(r, "I divide {int} by {int}", "s.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        r = Registry.addStep(r, "I divide 1 by 0", "s.ts", 2, NOOP_HANDLER, StepKind.STIMULUS);
        String src = "# Ambiguous\n\nI divide 1 by 0.\n\n```error\nboom\n```\n";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("e.md", src), r, Reference.emptyWorkspace());
        List<Diagnostics.DiagnosticCode> codes = result.diagnostics().stream()
                .map(Diagnostics.Diagnostic::code)
                .sorted()
                .toList();
        assertEquals(
                List.of(
                        Diagnostics.DiagnosticCode.AMBIGUOUS_MATCH,
                        Diagnostics.DiagnosticCode.ERROR_FENCE_WITHOUT_STEP),
                codes);
    }

    @Test
    void aDocStringStepCarriesTheFenceBodySpanOnItsPlan() {
        Registry r = Registry.addStep(
                Registry.createRegistry(), "the payload is", "s.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        String source = """
                # T

                the payload is:

                ```json
                { "ok": true }
                ```""";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("d.md", source), r, Reference.emptyWorkspace());
        Ast.Fence docString = result.examples().get(0).steps().get(0).docString();
        if (docString == null) fail("no docString");
        assertEquals("{ \"ok\": true }\n", docString.body());
        // The span slices back to the exact body content (trailing newline included).
        assertEquals(
                "{ \"ok\": true }\n",
                source.substring(
                        docString.bodySpan().startOffset(), docString.bodySpan().endOffset()));
    }

    // ---- Example boundaries (ADR 0012, ADR 0022) -------------------------------

    private static List<List<String>> stepTexts(String source) {
        return Plan.plan(Parse.parse("m.md", source), reg(), Reference.emptyWorkspace()).examples().stream()
                .map(e -> e.steps().stream().map(Plan.PlannedStep::text).toList())
                .toList();
    }

    @Test
    void consecutiveMatchingParagraphsAreAnExampleEach() {
        String source = "I have 100 in my account.\n\nI withdraw 40.\n\nI should have 60 left.";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("m.md", source), reg(), Reference.emptyWorkspace());
        assertEquals(
                List.of(
                        List.of("I have 100 in my account"),
                        List.of("I withdraw 40"),
                        List.of("I should have 60 left")),
                stepTexts(source));
        assertEquals(
                List.of("I have 100 in my account", "I withdraw 40", "I should have 60 left"),
                result.examples().stream().map(Plan.PlannedExample::key).toList());
    }

    @Test
    void theItemsOfAListAreTheStepsOfOneExample() {
        String source = "- I have 100 in my account.\n- I withdraw 40.\n- I should have 60 left.";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("m.md", source), reg(), Reference.emptyWorkspace());
        assertEquals(1, result.examples().size());
        assertEquals(
                List.of("I have 100 in my account", "I withdraw 40", "I should have 60 left"),
                result.examples().get(0).steps().stream()
                        .map(Plan.PlannedStep::text)
                        .toList());
        // The key is the first matching item's text.
        assertEquals("I have 100 in my account", result.examples().get(0).key());
    }

    @Test
    void aListAfterAMatchingParagraphStartsANewExampleAndSoDoesAParagraphAfterAList() {
        String source = "I have 100 in my account.\n\n- I withdraw 40.\n- I should have 60 left.\n\nI withdraw 40.";
        assertEquals(
                List.of(
                        List.of("I have 100 in my account"),
                        List.of("I withdraw 40", "I should have 60 left"),
                        List.of("I withdraw 40")),
                stepTexts(source));
    }

    @Test
    void aMatchingParagraphAfterATableOrADocStringContinuesTheExample() {
        String table = "I have 100 in my account.\n\n| a |\n| - |\n| 1 |\n\nI withdraw 40.";
        String fence = "I have 100 in my account.\n\n```\ntext\n```\n\nI withdraw 40.";
        for (String source : List.of(table, fence)) {
            assertEquals(List.of(List.of("I have 100 in my account", "I withdraw 40")), stepTexts(source));
        }
    }

    @Test
    void onlyTheParagraphStraightAfterATableContinuesTheExample() {
        String source = "I have 100 in my account.\n\n| a |\n| - |\n| 1 |\n\nI withdraw 40.\n\nI should have 60 left.";
        assertEquals(
                List.of(List.of("I have 100 in my account", "I withdraw 40"), List.of("I should have 60 left")),
                stepTexts(source));
    }

    @Test
    void aThematicBreakBetweenMatchingParagraphsSplitsThemIntoTwoExamples() {
        String source = "I have 100 in my account.\n\n---\n\nI withdraw 40.";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("h.md", source), reg(), Reference.emptyWorkspace());
        assertEquals(2, result.examples().size());
        assertEquals(
                List.of(List.of("I have 100 in my account"), List.of("I withdraw 40")),
                result.examples().stream()
                        .map(e -> e.steps().stream().map(Plan.PlannedStep::text).toList())
                        .toList());
    }

    @Test
    void aHeadingBetweenMatchingParagraphsSplitsThemIntoTwoExamples() {
        String source = "I have 100 in my account.\n\n## Next\n\nI withdraw 40.";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("hd.md", source), reg(), Reference.emptyWorkspace());
        assertEquals(2, result.examples().size());
        assertEquals(List.of("Next"), result.examples().get(1).scopeStack());
    }

    @Test
    void aNonMatchingParagraphBetweenMatchingParagraphsSplitsTheExample() {
        String source = "I have 100 in my account.\n\nJust explaining what happens next.\n\nI withdraw 40.";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("p.md", source), reg(), Reference.emptyWorkspace());
        assertEquals(2, result.examples().size());
        assertEquals(
                List.of(List.of("I have 100 in my account"), List.of("I withdraw 40")),
                result.examples().stream()
                        .map(e -> e.steps().stream().map(Plan.PlannedStep::text).toList())
                        .toList());
    }

    @Test
    void leadingAndTrailingProseDoesNotMergeIntoAnExample() {
        String source = "A preamble that matches nothing.\n\nI withdraw 40.\n\nA closing remark.";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("pp.md", source), reg(), Reference.emptyWorkspace());
        assertEquals(1, result.examples().size());
        assertEquals(
                List.of("I withdraw 40"),
                result.examples().get(0).steps().stream()
                        .map(Plan.PlannedStep::text)
                        .toList());
    }

    @Test
    void theMultiTableShapeFromIssue61TwoTablesInOneExampleSurviveBlankLines() {
        Registry r = Registry.createRegistry();
        r = Registry.addStep(r, "the following users have been imported", "s.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        r = Registry.addStep(r, "the following assets have been imported", "s.ts", 2, NOOP_HANDLER, StepKind.STIMULUS);
        String source = """
                Given the following users have been imported:

                | email | name |
                | ----- | ---- |
                | a@b.c | Ada  |

                And the following assets have been imported:

                | name  |
                | ----- |
                | Moose |""";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("basket.md", source), r, Reference.emptyWorkspace());
        assertEquals(1, result.examples().size());
        Plan.PlannedExample ex = result.examples().get(0);
        assertEquals(2, ex.steps().size());
        assertEquals(1, ex.steps().get(0).dataTable().rows().size());
        assertEquals(1, ex.steps().get(1).dataTable().rows().size());
    }

    @Test
    void anOathThatPlansNoExampleIsReportedOnceAtItsFirstHeading() {
        Ast.Doc doc = Parse.parse("p.md", "Opening prose.\n\n# Prose\n\nI have 5 cukes in my belly.");
        List<Diagnostics.Diagnostic> diagnostics = Plan.plan(doc, Registry.createRegistry(), Reference.emptyWorkspace())
                .diagnostics();
        assertEquals(1, diagnostics.size());
        Diagnostics.Diagnostic diagnostic = diagnostics.get(0);
        assertEquals(Diagnostics.DiagnosticCode.OATH_WITHOUT_EXAMPLES, diagnostic.code());
        assertEquals(Diagnostics.Severity.ERROR, diagnostic.severity());
        assertEquals(3, diagnostic.span().startLine());
        assertEquals(1, diagnostic.span().startCol());
        assertEquals(3, diagnostic.span().endLine());
    }

    @Test
    void anOathWithNoHeadingIsReportedAtItsFirstParagraphAnEmptyOneAtItsStart() {
        assertEquals(List.of(List.of("OATH_WITHOUT_EXAMPLES", 2, 12)), oathDiagnosticsAt("\nJust prose."));
        assertEquals(List.of(List.of("OATH_WITHOUT_EXAMPLES", 1, 0)), oathDiagnosticsAt(""));
    }

    private static List<List<Object>> oathDiagnosticsAt(String source) {
        return Plan.plan(Parse.parse("p.md", source), Registry.createRegistry(), Reference.emptyWorkspace())
                .diagnostics()
                .stream()
                .map(d -> List.<Object>of(
                        d.code().name(), d.span().startLine(), d.span().endOffset()))
                .toList();
    }

    // #220: an example in which every step is a stimulus checks nothing but that its steps don't
    // throw.
    private static Registry bank() {
        Registry r = Registry.createRegistry();
        r = Registry.addStep(r, "{word} deposits {int}", "bank.steps.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        r = Registry.addStep(r, "{word} withdraws {int}", "bank.steps.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        r = Registry.addStep(r, "{word}'s balance is {int}", "bank.steps.ts", 1, NOOP_HANDLER, StepKind.SENSOR);
        r = Registry.addStep(r, "{word} closes the account", "bank.steps.ts", 1, NOOP_HANDLER, null);
        r = Registry.addStep(r, "debtor owes creditor", "bank.steps.ts", 1, NOOP_HANDLER, StepKind.SENSOR);
        r = Registry.addStep(r, "debtor pays creditor", "bank.steps.ts", 1, NOOP_HANDLER, StepKind.STIMULUS);
        return r;
    }

    private static List<Diagnostics.Diagnostic> withoutSensor(String source) {
        return withoutSensor(source, Map.of());
    }

    private static List<Diagnostics.Diagnostic> withoutSensor(
            String source, Map<String, Diagnostics.DiagnosticLevel> levels) {
        return Plan.plan(Parse.parse("bank.md", source), bank(), Reference.emptyWorkspace(), levels)
                .diagnostics()
                .stream()
                .filter(d -> d.code() == Diagnostics.DiagnosticCode.EXAMPLE_WITHOUT_SENSOR)
                .toList();
    }

    @Test
    void anExampleInWhichEveryStepIsAStimulusIsAWarningOverTheWholeExample() {
        List<Diagnostics.Diagnostic> found = withoutSensor("# Bank\n\nAlice deposits 100.\nAlice withdraws 30.\n");
        assertEquals(1, found.size());
        Diagnostics.Diagnostic diagnostic = found.get(0);
        assertEquals(Diagnostics.Severity.WARNING, diagnostic.severity());
        assertEquals(
                "This example has no sensor, so it checks nothing but that its steps don't throw. Write a sensor for "
                        + "the outcome it describes.",
                diagnostic.message());
        Span span = diagnostic.span();
        assertEquals(List.of(3, 1, 4, 20), List.of(span.startLine(), span.startCol(), span.endLine(), span.endCol()));
    }

    @Test
    void theLevelDecidesOffReportsNothingWarnAWarningErrorAnError() {
        String source = "Alice deposits 100.\n";
        assertEquals(List.of(), severitiesAt(source, Diagnostics.DiagnosticLevel.OFF));
        assertEquals(List.of(Diagnostics.Severity.WARNING), severitiesAt(source, Diagnostics.DiagnosticLevel.WARN));
        assertEquals(List.of(Diagnostics.Severity.ERROR), severitiesAt(source, Diagnostics.DiagnosticLevel.ERROR));
        // Left out of the levels, and with no levels at all, it has its default.
        assertEquals(
                List.of(Diagnostics.Severity.WARNING),
                withoutSensor(source, Map.of()).stream()
                        .map(Diagnostics.Diagnostic::severity)
                        .toList());
        assertEquals(
                List.of(Diagnostics.Severity.WARNING),
                Plan.plan(Parse.parse("bank.md", source), bank(), Reference.emptyWorkspace()).diagnostics().stream()
                        .map(Diagnostics.Diagnostic::severity)
                        .toList());
    }

    private static List<Diagnostics.Severity> severitiesAt(String source, Diagnostics.DiagnosticLevel level) {
        return withoutSensor(source, Map.of(Diagnostics.EXAMPLE_WITHOUT_SENSOR, level)).stream()
                .map(Diagnostics.Diagnostic::severity)
                .toList();
    }

    @Test
    void anExampleWithASensorIsNotReportedWhereverTheSensorSits() {
        assertEquals(List.of(), withoutSensor("Alice deposits 100.\nAlice's balance is 70.\n"));
        assertEquals(List.of(), withoutSensor("Alice's balance is 70.\nAlice deposits 100.\n"));
    }

    @Test
    void eachExampleWithoutASensorIsReportedOnItsOwnInDocumentOrder() {
        String source = "Alice deposits 100.\n\n---\n\nBob deposits 5.\nBob's balance is 70.\n\n---\n\n"
                + "Carol withdraws 1.\n";
        assertEquals(
                List.of(1, 10),
                withoutSensor(source).stream().map(d -> d.span().startLine()).toList());
    }

    @Test
    void anExpectedToFailExampleNeedsNoSensorItsFailureIsTheOutcome() {
        assertEquals(List.of(), withoutSensor("Alice withdraws 30.\n\n```error\nInsufficient funds\n```\n"));
    }

    // A step registered without a role settles nothing either way.
    @Test
    void anExampleHoldingAStepWithNoRoleIsNotReported() {
        assertEquals(List.of(), withoutSensor("Alice deposits 100.\nAlice closes the account.\n"));
    }

    // The ambiguous sentence is not planned, and it may be the sensor.
    @Test
    void noExampleIsReportedWhileTheOathHasAnErrorAtAnyLevel() {
        Registry registry =
                Registry.addStep(bank(), "Alice's balance is 70", "more.steps.ts", 1, NOOP_HANDLER, StepKind.SENSOR);
        String source = "Alice deposits 100.\nAlice's balance is 70.\n\n---\n\nBob deposits 5.\n";
        Plan.ExecutionPlan result = Plan.plan(
                Parse.parse("bank.md", source),
                registry,
                Reference.emptyWorkspace(),
                Map.of(Diagnostics.EXAMPLE_WITHOUT_SENSOR, Diagnostics.DiagnosticLevel.ERROR));
        assertEquals(
                List.of(Diagnostics.DiagnosticCode.AMBIGUOUS_MATCH),
                result.diagnostics().stream().map(Diagnostics.Diagnostic::code).toList());
    }

    @Test
    void itIsReportedAfterEveryOtherDiagnosticOfTheOath() {
        String source = "- Alice deposits 100.\n\n<!-- @slow -->\n- Alice withdraws 30.\n";
        Plan.ExecutionPlan result = Plan.plan(Parse.parse("bank.md", source), bank(), Reference.emptyWorkspace());
        assertEquals(
                List.of(
                        Diagnostics.DiagnosticCode.TAG_MERGES_INTO_EXAMPLE,
                        Diagnostics.DiagnosticCode.EXAMPLE_WITHOUT_SENSOR),
                result.diagnostics().stream().map(Diagnostics.Diagnostic::code).toList());
    }

    @Test
    void aHeaderBoundTableIsReportedOnceAtItsBindingParagraph() {
        String table = "\n\n| debtor | creditor |\n| --- | --- |\n| Alice | Bob |\n| Bob | Carol |\n";
        assertEquals(List.of(), withoutSensor("debtor owes creditor" + table));
        assertEquals(
                List.of(List.of(1, 1, 1, 21)),
                withoutSensor("debtor pays creditor" + table).stream()
                        .map(d -> List.of(
                                d.span().startLine(),
                                d.span().startCol(),
                                d.span().endLine(),
                                d.span().endCol()))
                        .toList());
    }
}
