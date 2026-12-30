package dev.varar.runner;

import dev.varar.core.Failure;
import dev.varar.core.Result;
import java.util.List;
import java.util.stream.Collectors;

/**
 * Formats a caught step exception into human-readable text — a pure formatter over
 * {@link Failure#toFailure}'s {@link Result.ExampleFailure} payload. {@code varar-junit}'s
 * engine work uses {@link #renderFailure} to build the message passed to JUnit
 * Platform's {@code TestExecutionResult.failed(Throwable)}.
 *
 * <p>Deliberately does not re-inspect {@code error}'s type itself: {@link
 * Failure#toFailure} already dispatches cell-mismatch vs. doc-string-mismatch vs.
 * everything else and extracts the failing line; this class only renders whatever it
 * already produced.
 *
 * <p>{@link Result.CellFailure} carries only {@code from}/{@code to} (absolute source
 * offsets) and {@code actual} — no {@code column} and no {@code expected} value is
 * stored there ({@code Failure.toFailure} deliberately drops both at this layer, since
 * the original markdown text at {@code [from, to)} IS the expected value, so it isn't
 * duplicated into the payload). So "expected" is rendered here by slicing {@code
 * source}, and no column name is available to render — a deliberate simplification
 * inherited from {@code Result.CellFailure}'s actual shape, not an oversight.
 */
public final class Render {

    private Render() {}

    /**
     * Renders {@code error} (as caught while running an example planned from {@code
     * source} at {@code path}) into a human-readable failure message.
     *
     * @param error the caught step exception.
     * @param source the oath's full markdown text, used to slice the expected value for
     *     a cell/doc-string mismatch (the payload stores only source offsets).
     * @param path the oath's path, as it would appear in an injected stack frame — passed
     *     through to {@link Failure#toFailure} to resolve the failing line.
     */
    public static String renderFailure(Throwable error, String source, String path) {
        return renderFailure(error, source, path, 1);
    }

    /**
     * As {@link #renderFailure(Throwable, String, String)}, also reporting what failed while
     * releasing the example's state (ADR 0021) on {@code firstLine}, the example's first line:
     * after the example's own failure, or alone when its steps passed.
     */
    public static String renderFailure(Throwable error, String source, String path, int firstLine) {
        Failure.ExampleFailures failures = Failure.toExampleFailures(error, path, firstLine);
        List<Result.ExampleFailure> released = failures.releaseFailures();
        Result.ExampleFailure failure = failures.failure();
        if (failure == null) {
            return "line " + firstLine + ": releasing the example's state failed"
                    + (released.size() == 1 ? ": " + released.get(0).message() : ":\n" + bullets(released));
        }
        String own = failure.cells() != null
                ? failure.cells().stream()
                        .map(cell -> renderCellFailure(failure.line(), source, cell))
                        .collect(Collectors.joining("\n"))
                : "line " + failure.line() + ": " + failure.message();
        return released.isEmpty()
                ? own
                : own + "\n\nline " + firstLine + ": releasing the example's state also failed:\n" + bullets(released);
    }

    private static String bullets(List<Result.ExampleFailure> released) {
        return released.stream().map(r -> "  - " + r.message()).collect(Collectors.joining("\n"));
    }

    /** Renders one mismatched cell, slicing {@code source} for the expected value. */
    private static String renderCellFailure(int line, String source, Result.CellFailure cell) {
        String expected = source.substring(cell.from(), cell.to());
        String difference =
                cell.difference() == null ? "" : " (" + cell.difference().summary() + ")";
        return "line " + line + ": expected \"" + expected + "\", got \"" + cell.actual() + "\"" + difference;
    }
}
