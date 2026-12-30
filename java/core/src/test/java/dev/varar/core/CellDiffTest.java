package dev.varar.core;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** Translated from {@code typescript/packages/core/tests/cell-diff.test.ts}. */
class CellDiffTest {

    private static final Span SPAN = new Span(0, 1, 1, 1, 1, 2);
    private static final List<CellDiff.RowCheck> CHECKS =
            List.of(new CellDiff.RowCheck("dice", "3, 3, 3, 4, 4", SPAN), new CellDiff.RowCheck("score", "9", SPAN));

    @Test
    void aReturnedColumnThatMatchesItsCellIsNoMismatch() {
        assertEquals(List.of(), CellDiff.compareRow(Map.of("score", 9), CHECKS));
    }

    @Test
    void aReturnedColumnThatDiffersIsNotOkWithExpectedAndActual() {
        List<CellMismatch> diffs = CellDiff.compareRow(Map.of("score", 6), CHECKS);
        assertEquals(List.of(CellMismatch.ofText("score", SPAN, "9", "6")), diffs);
    }

    @Test
    void columnsThatAreNotReturnedAreInputsNotChecked() {
        // `dice` is never returned, so it never appears in the mismatches.
        assertEquals(
                List.of("score"),
                CellDiff.compareRow(Map.of("score", 6), CHECKS).stream()
                        .map(CellMismatch::label)
                        .toList());
    }

    // #114: only the returned columns are checked, so a key must name a column —
    // a misspelt one would otherwise check nothing.
    @Test
    void aReturnedKeyThatIsNotAColumnIsAShapeError() {
        CellDiff.ReturnShapeException e = assertThrows(
                CellDiff.ReturnShapeException.class,
                () -> CellDiff.compareRow(Map.of("score", "9", "nope", 1), CHECKS));
        assertEquals("unknown column \"nope\"", e.getMessage());
    }

    @Test
    void aReturnedRowWithNoColumnOfTheTableIsAShapeError() {
        CellDiff.ReturnShapeException e =
                assertThrows(CellDiff.ReturnShapeException.class, () -> CellDiff.compareRow(Map.of(), CHECKS));
        assertEquals("returned no column of the table", e.getMessage());
    }

    @Test
    void nullNonMapReturnChecksNothing() {
        assertEquals(List.of(), CellDiff.compareRow(null, CHECKS));
        assertEquals(List.of(), CellDiff.compareRow(42, CHECKS));
    }

    @Test
    void cellMismatchExceptionCarriesTheCellsAndIsDetectable() {
        CellDiff.CellMismatchException err =
                new CellDiff.CellMismatchException(List.of(CellMismatch.ofText("score", SPAN, "9", "6")));
        assertTrue(CellDiff.isCellMismatchException(err));
        assertFalse(CellDiff.isCellMismatchException(new RuntimeException("x")));
        assertEquals("6", err.cells().get(0).actual().text());
        assertTrue(err.getMessage().contains("score"));
    }

    // Build a real Table (with cellSpans) by parsing a markdown table.
    private record ParsedTable(Ast.Table table, String source) {}

    private static ParsedTable tableOf(String source) {
        Ast.Doc doc = Parse.parse("t.md", source);
        Ast.Table table = doc.examples().get(0).body().stream()
                .filter(b -> b instanceof Ast.Table)
                .map(b -> (Ast.Table) b)
                .findFirst()
                .orElseThrow(() -> new IllegalStateException("no table parsed"));
        return new ParsedTable(table, source);
    }

    private static final String TABLE_SRC = """
            # T

            these:

            | before | after |
            | ------ | ----- |
            | var    | VAR   |
            | bdd    | BDD   |""";

    @Test
    void compareTableArrayOfArraysFullMatchAllOk() {
        Ast.Table table = tableOf(TABLE_SRC).table();
        List<CellMismatch> diffs = CellDiff.compareTable(List.of(List.of("var", "VAR"), List.of("bdd", "BDD")), table);
        assertEquals(List.of(), diffs);
    }

    @Test
    void compareTableArrayOfRecordsFullMatchAllOk() {
        Ast.Table table = tableOf(TABLE_SRC).table();
        List<CellMismatch> diffs = CellDiff.compareTable(
                List.of(Map.of("before", "var", "after", "VAR"), Map.of("before", "bdd", "after", "BDD")), table);
        assertEquals(List.of(), diffs);
    }

    @Test
    void compareTableOneWrongCellNotOkWithExpectedActualSpan() {
        ParsedTable parsed = tableOf(TABLE_SRC);
        List<CellMismatch> diffs =
                CellDiff.compareTable(List.of(List.of("var", "WRONG"), List.of("bdd", "BDD")), parsed.table());
        List<CellMismatch> bad = diffs;
        assertEquals(1, bad.size());
        assertEquals("after", bad.get(0).label());
        assertEquals("VAR", bad.get(0).expected().text());
        assertEquals("WRONG", bad.get(0).actual().text());
        assertEquals(
                "VAR",
                parsed.source()
                        .substring(
                                bad.get(0).span().startOffset(),
                                bad.get(0).span().endOffset()));
    }

    @Test
    void compareTableNumbersAreStringifiedBeforeCompare() {
        Ast.Table table = tableOf("""
                                # T

                                these:

                                | n |
                                | - |
                                | 7 |""").table();
        assertEquals(List.of(), CellDiff.compareTable(List.of(List.of(7)), table));
    }

    @Test
    void compareTableNullReturnChecksNothing() {
        Ast.Table table = tableOf(TABLE_SRC).table();
        assertEquals(List.of(), CellDiff.compareTable(null, table));
    }

    // #114: a record checks only the columns it has, so a table can carry columns
    // for people alone (a "why") that the step never echoes back.
    @Test
    void compareTableARecordChecksOnlyTheColumnsItReturns() {
        Ast.Table table = tableOf(TABLE_SRC).table();
        List<CellMismatch> diffs =
                CellDiff.compareTable(List.of(Map.of("after", "VAR"), Map.of("after", "BDX")), table);
        assertEquals(
                List.of(List.of("after", "BDD", "BDX")),
                diffs.stream()
                        .map(d -> List.of(
                                d.label(), d.expected().text(), d.actual().text()))
                        .toList());
    }

    @Test
    void compareTableARecordKeyThatIsNotAColumnIsAShapeError() {
        Ast.Table table = tableOf(TABLE_SRC).table();
        CellDiff.ReturnShapeException e = assertThrows(
                CellDiff.ReturnShapeException.class,
                () -> CellDiff.compareTable(
                        List.of(Map.of("after", "VAR"), Map.of("before", "bdd", "aftr", "BDD")), table));
        assertEquals("row 1: unknown column \"aftr\"", e.getMessage());
    }

    @Test
    void compareTableARecordWithNoColumnOfTheTableIsAShapeError() {
        Ast.Table table = tableOf(TABLE_SRC).table();
        CellDiff.ReturnShapeException e = assertThrows(
                CellDiff.ReturnShapeException.class,
                () -> CellDiff.compareTable(List.of(Map.of("after", "VAR"), Map.of()), table));
        assertEquals("row 1: returned no column of the table", e.getMessage());
    }

    @Test
    void compareTableShapeTypeErrorsThrowReturnShapeException() {
        Ast.Table table = tableOf(TABLE_SRC).table();
        assertThrows(CellDiff.ReturnShapeException.class, () -> CellDiff.compareTable("nope", table)); // not a list
        assertThrows(
                CellDiff.ReturnShapeException.class,
                () -> CellDiff.compareTable(List.of(List.of("var", "VAR")), table)); // wrong row count
        assertThrows(
                CellDiff.ReturnShapeException.class,
                () -> CellDiff.compareTable(List.of(List.of("var"), List.of("bdd")), table)); // wrong width
        assertThrows(
                CellDiff.ReturnShapeException.class,
                () -> CellDiff.compareTable(
                        List.of(List.of("var", "VAR"), Map.of("before", "bdd", "after", "BDD")), table)); // mixed forms
    }
}
