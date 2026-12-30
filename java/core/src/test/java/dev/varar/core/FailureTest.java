package dev.varar.core;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * Translated from {@code typescript/packages/core/tests/failure.test.ts}, adapted for Java's structured {@link
 * StackTraceElement} stack (see {@code Failure.java}'s class javadoc for why): the TS test
 * manually assigns a text {@code err.stack}; here a synthetic {@link StackTraceElement} plays
 * the same role as the frame {@code execute.ts}'s {@code augmentStack} would inject.
 */
class FailureTest {

    @Test
    void toFailureExtractsCellsFromACellMismatchException() {
        String source = "a | 5 |";
        CellDiff.CellMismatchException err = new CellDiff.CellMismatchException(
                List.of(CellMismatch.ofText("n", Span.spanFromOffsets(source, 4, 5), "5", "4")));
        Result.ExampleFailure f = Failure.toFailure(err, "oath.md", 3);
        assertEquals(List.of(new Result.CellFailure(4, 5, "4", "4", null, null)), f.cells());
        assertEquals(String.class, f.message().getClass());
        assertEquals(String.class, f.stack().getClass());
    }

    @Test
    void toFailureExtractsADocStringMismatchAsACell() {
        String source = "Hello!\n";
        CellMismatch diff =
                DocStringDiff.compareDocString("Goodbye!\n", "Hello!\n", Span.spanFromOffsets(source, 0, 7));
        Result.ExampleFailure f =
                Failure.toFailure(new CellDiff.CellMismatchException(java.util.List.of(diff)), "oath.md", 3);
        assertEquals(
                java.util.List.of(new Result.CellFailure(0, 7, "\"Goodbye!\\n\"", "Goodbye!\n", null, null)),
                f.cells());
    }

    @Test
    void toFailureLeavesCellsNullForAPlainExceptionOrReturnShapeException() {
        assertNull(Failure.toFailure(new RuntimeException("nope"), "oath.md", 3).cells());
        assertNull(Failure.toFailure(new CellDiff.ReturnShapeException("bad"), "oath.md", 3)
                .cells());
    }

    @Test
    void toFailureReadsTheFailingLineFromAnInjectedStackFrameElseFallsBack() {
        RuntimeException err = new RuntimeException("boom");
        err.setStackTrace(new StackTraceElement[] {
            new StackTraceElement("Handler", "handle", "steps.java", 1),
            new StackTraceElement("Step", "run", "docs/a.md", 12)
        });
        assertEquals(12, Failure.toFailure(err, "docs/a.md", 99).line());

        RuntimeException noFrame = new RuntimeException("boom");
        noFrame.setStackTrace(new StackTraceElement[] {new StackTraceElement("Handler", "handle", "steps.java", 1)});
        assertEquals(99, Failure.toFailure(noFrame, "docs/a.md", 99).line());
    }

    @Test
    void toFailureRegexEscapesTheOathPathADotIsLiteral() {
        RuntimeException err = new RuntimeException("boom");
        // 'X' stands in for the dot: if the oath path's `.` were treated as a regex wildcard it
        // would match this frame; escaped, it must not.
        err.setStackTrace(new StackTraceElement[] {new StackTraceElement("Step", "run", "aXmd", 7)});
        // oathPath "a.md" must NOT match "aXmd".
        assertEquals(42, Failure.toFailure(err, "a.md", 42).line());
    }
}
