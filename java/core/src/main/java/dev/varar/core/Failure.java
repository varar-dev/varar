package dev.varar.core;

import java.io.PrintWriter;
import java.io.StringWriter;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Converts a caught step exception into the structured {@link Result.ExampleFailure} payload —
 * port of {@code typescript/packages/core/src/failure.ts}. Shared by every producer so failures are
 * byte-identical. Called only on the failure path, so it always returns a payload.
 *
 * <p><b>Stack-frame adaptation for Java:</b> TS's {@code error.stack} is a mutable, freely
 * splice-able string; {@code execute.ts}'s {@code augmentStack} injects a synthetic {@code
 * "    at <label> (<oathPath>:<line>:<col>)"} text line into it, which {@code failingLine} then
 * regex-extracts. Java's {@link Throwable} has no equivalent freeform-text stack — its {@code
 * StackTraceElement[]} is a structured type — so the Java-native equivalent (for a later
 * executor task to produce, mirroring {@code augmentStack}) is a synthetic {@link
 * StackTraceElement} whose {@code fileName}/{@code lineNumber} are the oath path/line, prepended
 * to the exception's stack trace via {@code Throwable.setStackTrace}. This class reads the
 * printed stack trace text ({@link #stackTraceText}) the same way {@code failing_line} in the
 * Python port reads {@code error.stack} — i.e. it doesn't care how the frame got there, only that
 * a rendered {@code "<oathPath>:<line>)"} substring is present. (Java's rendered frames have no
 * column, unlike V8's, hence the regex here has no trailing {@code :\d+} for a column.)
 */
public final class Failure {

    private Failure() {}

    /**
     * A thrown step error → the {@code ExampleResult.failure} payload.
     *
     * @param error the caught step exception.
     * @param oathPath the oath's path, as it would appear in an injected stack frame.
     * @param fallbackLine used when no frame matching {@code oathPath} is found in the stack.
     */
    public static Result.ExampleFailure toFailure(Throwable error, String oathPath, int fallbackLine) {
        String stack = stackTraceText(error);
        String message = error.getMessage() != null ? error.getMessage() : String.valueOf(error);

        List<Result.CellFailure> cells = null;
        if (CellDiff.isCellMismatchException(error)) {
            List<Result.CellFailure> failing = new ArrayList<>();
            for (CellMismatch c : ((CellDiff.CellMismatchException) error).cells()) {
                failing.add(cellFailure(c));
            }
            if (!failing.isEmpty()) cells = List.copyOf(failing);
        }

        // The failing step may have been spliced in from another oath (ADR 0016). Its line lives
        // in THAT document's injected frame, and every offset in this payload is relative to it.
        String docPath = FailureAnchor.attachedDocPath(error);
        Integer line = failingLine(stack, docPath != null ? docPath : oathPath);
        // The executor attached the anchor when it caught the exception, so this is the failing
        // step's span (or the first mismatched cell's). Null only when the exception never passed
        // through a step — then the line is all a renderer gets.
        Span anchor = FailureAnchor.attached(error);
        Result.AnchorRange range =
                anchor == null ? null : new Result.AnchorRange(anchor.startOffset(), anchor.endOffset());
        return new Result.ExampleFailure(line != null ? line : fallbackLine, message, stack, cells, range, docPath);
    }

    /**
     * What an example that threw reports in its run result: {@code failure} for what failed in
     * its steps ({@code null} when they passed), {@code releaseFailures} for what failed while
     * releasing its state (ADR 0021), empty when nothing did.
     */
    public record ExampleFailures(Result.ExampleFailure failure, List<Result.ExampleFailure> releaseFailures) {
        public ExampleFailures {
            releaseFailures = List.copyOf(releaseFailures);
        }
    }

    /**
     * Port of {@code toExampleFailures} in {@code failure.ts}: splits what an example threw into
     * its own failure and its release failures. An example whose steps passed and whose release
     * threw has only release failures. A release error has no step, so its {@code line} is the
     * example's {@code firstLine}.
     */
    public static ExampleFailures toExampleFailures(Throwable error, String oathPath, int firstLine) {
        List<Result.ExampleFailure> released = new ArrayList<>();
        for (Throwable e : Release.releaseFailures(error)) {
            released.add(new Result.ExampleFailure(firstLine, Release.messageOf(e), stackTraceText(e), null));
        }
        Result.ExampleFailure failure = Release.isReleaseOnly(error) ? null : toFailure(error, oathPath, firstLine);
        return new ExampleFailures(failure, released);
    }

    /** Recovers the 1-based failing line from an injected {@code "<oathPath>:<line>)"} frame. */
    /** One mismatched cell as the run result carries it (ADR 0014, ADR 0023). */
    static Result.CellFailure cellFailure(CellMismatch c) {
        CellMismatch.FileContent file = c.actualFile();
        Result.CellDifference difference = null;
        if (c.difference() != null) {
            CellMismatch.FileContent picture = c.difference().file();
            difference = new Result.CellDifference(
                    c.difference().summary(),
                    picture == null ? null : picture.path(),
                    picture == null ? null : picture.mediaType());
        }
        return new Result.CellFailure(
                c.span().startOffset(),
                c.span().endOffset(),
                c.actual().text(),
                c.replacement(),
                file == null ? null : file.mediaType(),
                difference);
    }

    /**
     * The files a failure produced (ADR 0023): each mismatched image's actual side, and the
     * picture of its difference when there is one. The shell writes them, relative to the
     * project; the core writes nothing.
     */
    public static List<CellMismatch.FileContent> producedFiles(Throwable error) {
        if (!CellDiff.isCellMismatchException(error)) return List.of();
        List<CellMismatch.FileContent> files = new ArrayList<>();
        for (CellMismatch c : ((CellDiff.CellMismatchException) error).cells()) {
            if (c.actualFile() != null) files.add(c.actualFile());
            if (c.difference() != null && c.difference().file() != null) {
                files.add(c.difference().file());
            }
        }
        return List.copyOf(files);
    }

    private static Integer failingLine(String stack, String oathPath) {
        Pattern pattern = Pattern.compile(Pattern.quote(oathPath) + ":(\\d+)\\)");
        Matcher m = pattern.matcher(stack);
        return m.find() ? Integer.valueOf(m.group(1)) : null;
    }

    private static String stackTraceText(Throwable error) {
        StringWriter sw = new StringWriter();
        error.printStackTrace(new PrintWriter(sw));
        return sw.toString();
    }
}
