package dev.varar.core;

import java.util.regex.Pattern;

/**
 * Doc-string comparison — port of {@code typescript/packages/core/src/doc-string-diff.ts}.
 *
 * <p>A doc string is ONE CELL, compared whole, so a difference is an ordinary {@link CellMismatch}
 * and the executor throws the same {@link CellDiff.CellMismatchException} as any other cell.
 */
public final class DocStringDiff {

    private DocStringDiff() {}

    /**
     * The label a doc-string cell carries in a {@link CellMismatch}, so its mismatch message
     * reads {@code doc string: expected … but was …}.
     */
    public static final String DOC_STRING_LABEL = "doc string";

    /**
     * Compares a doc-string step's returned value against the fence body content. Exact equality
     * (the body includes its trailing newline). {@code null} → no check (the step asserted
     * nothing). A non-string return is an author mistake → {@link CellDiff.ReturnShapeException}.
     *
     * <p>{@code expected}/{@code actual} are quoted: a doc string routinely differs only in
     * whitespace, and bare text would render a missing trailing newline as no difference at all.
     */
    public static CellMismatch compareDocString(Object returned, String content, Span span) {
        if (returned == null) return null;
        if (!(returned instanceof String s)) {
            throw new CellDiff.ReturnShapeException(
                    "expected a doc string (string), got " + returned.getClass().getSimpleName());
        }
        if (s.equals(content)) return null;
        return new CellMismatch(
                        DOC_STRING_LABEL,
                        span,
                        new CellMismatch.Side(content, quote(content)),
                        new CellMismatch.Side(s, quote(s)))
                .withReplacement(fitsFence(s) ? s : null);
    }

    private static final Pattern FENCE_LINE = Pattern.compile("^ {0,3}(```|~~~)", Pattern.MULTILINE);

    /**
     * Whether a fenced block can hold this content as written: every line ends with a newline,
     * and none could be read as the closing fence.
     */
    private static boolean fitsFence(String content) {
        return (content.isEmpty() || content.endsWith("\n"))
                && !FENCE_LINE.matcher(content).find();
    }

    private static String quote(String s) {
        StringBuilder b = new StringBuilder(s.length() + 2);
        b.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '\\' -> b.append("\\\\");
                case '"' -> b.append("\\\"");
                case '\n' -> b.append("\\n");
                case '\r' -> b.append("\\r");
                case '\t' -> b.append("\\t");
                case '\b' -> b.append("\\b");
                case '\f' -> b.append("\\f");
                default -> {
                    if (c < 0x20) {
                        b.append(String.format("\\u%04x", (int) c));
                    } else {
                        b.append(c);
                    }
                }
            }
        }
        return b.append('"').toString();
    }
}
