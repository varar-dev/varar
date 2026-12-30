package dev.varar.core;

import java.util.regex.Pattern;

/**
 * A cell where the document and the software disagree — port of {@code CellMismatch} in {@code
 * typescript/packages/core/src/cell-diff.ts}.
 *
 * <p>A CELL is the atomic value a sensor checks against the document: a table cell, a
 * header-bound row's cell, a value captured from a paragraph by an expression parameter, a doc
 * string, or an image (ADR 0023). The compare functions answer the cells that differ, and only
 * those.
 *
 * <p>Both sides have the same shape: the value as it was compared, and the text a person reads.
 * {@code difference} says how the two differ, when something better than the two texts side by
 * side is known — an image comparator's summary, and its picture of the difference.
 *
 * <p>{@code replacement} is the exact text that, put at {@code span}, would make the cell pass
 * (ADR 0024). It is set only when the core knows the text is in the oath's own notation: a table
 * cell, a doc string's content, a parameter rendered by its type's {@code format}. It is null for
 * a fallback rendering, for an image (accepted by copying a file), and for a text the cell
 * cannot hold.
 */
public record CellMismatch(
        String label, Span span, Side expected, Side actual, Difference difference, String replacement) {

    /** A mismatch with nothing to say beyond its two sides. */
    public CellMismatch(String label, Span span, Side expected, Side actual) {
        this(label, span, expected, actual, null, null);
    }

    /** A mismatch that says how its two sides differ, and has no replacement. */
    public CellMismatch(String label, Span span, Side expected, Side actual, Difference difference) {
        this(label, span, expected, actual, difference, null);
    }

    /** This mismatch, with the text that would make the cell pass; null for none. */
    public CellMismatch withReplacement(String text) {
        return new CellMismatch(label, span, expected, actual, difference, text);
    }

    /**
     * One side of a mismatch. {@code value} is what was compared — typed by what the cell is, so
     * an adapter can hand both sides to its test framework's structural differ. {@code text} is
     * what a person reads, and what run results and conformance artifacts carry. {@code fallback}
     * is true when {@code text} is this port's best effort for a value it has no notation for.
     */
    public record Side(Object value, String text, boolean fallback) {
        public Side(Object value, String text) {
            this(value, text, false);
        }

        /** A side whose value is its own text. */
        public static Side of(String text) {
            return new Side(text, text, false);
        }
    }

    /**
     * A file the run produced. {@code path} is where it goes, relative to the project; the shell
     * writes {@code bytes} there. The core writes nothing.
     */
    public record FileContent(String path, String mediaType, byte[] bytes) {}

    /** How the two sides differ: in words, and optionally as a file. */
    public record Difference(String summary, FileContent file) {
        public Difference(String summary) {
            this(summary, null);
        }
    }

    /**
     * A mismatch between two texts: a table cell, or a header-bound row's. The actual text is
     * the replacement when a cell can hold it as written.
     */
    public static CellMismatch ofText(String label, Span span, String expected, String actual) {
        return new CellMismatch(label, span, Side.of(expected), Side.of(actual))
                .withReplacement(fitsTableCell(actual) ? actual : null);
    }

    private static final Pattern UNESCAPED_PIPE = Pattern.compile("(^|[^\\\\])\\|");

    /**
     * Whether a table cell can hold this text as written: a cell reaches a step trimmed, ends
     * at an unescaped {@code |}, and is one line.
     */
    static boolean fitsTableCell(String text) {
        return (text.isEmpty() || (!isSpace(text.charAt(0)) && !isSpace(text.charAt(text.length() - 1))))
                && text.indexOf('\n') < 0
                && text.indexOf('\r') < 0
                && !UNESCAPED_PIPE.matcher(text).find();
    }

    /** What JavaScript's {@code trim} removes. */
    private static boolean isSpace(char c) {
        return Character.isWhitespace(c) || Character.isSpaceChar(c) || c == '\uFEFF';
    }

    /** {@code label: expected … but was …}, with the difference's summary when there is one. */
    public String message() {
        String base = label + ": expected " + expected.text() + " but was " + actual.text();
        return difference == null ? base : base + " (" + difference.summary() + ")";
    }

    /** The actual side as a file the run produced, or null when it is a plain value. */
    public FileContent actualFile() {
        return actual.value() instanceof FileContent file ? file : null;
    }
}
