package dev.varar.core;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** Translated from {@code typescript/packages/core/tests/param-diff.test.ts}. */
class ParamDiffTest {

    private static final String SOURCE = "I should have 3 cukes in my big belly";

    private static Span span(int start, int end) {
        return Span.spanFromOffsets(SOURCE, start, end);
    }

    @Test
    void allElementsEqualEveryCellOk() {
        List<CellMismatch> diffs = ParamDiff.compareParams(
                List.of(3, "big"), List.of(3, "big"), List.of(span(14, 15), span(31, 34)), List.of("3", "big"));
        assertEquals(List.of(), diffs);
    }

    @Test
    void oneMismatchingElementThatCellIsNotOkWithExpectedActual() {
        List<CellMismatch> diffs = ParamDiff.compareParams(
                List.of(4, "big"), List.of(3, "big"), List.of(span(14, 15), span(31, 34)), List.of("3", "big"));
        assertEquals("cell 1", diffs.get(0).label());
        assertEquals("3", diffs.get(0).expected().text());
        assertEquals("4", diffs.get(0).actual().text());
        // Only the cell that differs is answered.
        assertEquals(1, diffs.size());
    }

    @Test
    void objectActualsCompareStructurallyAcrossReferences() {
        List<CellMismatch> diffs = ParamDiff.compareParams(
                List.of(Map.of("iso", "NO")), List.of(Map.of("iso", "NO")), List.of(span(0, 2)), List.of("NO"));
        assertEquals(List.of(), diffs);
    }
}
