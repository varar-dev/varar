package dev.varar.core;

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
 */
public record CellMismatch(String label, Span span, Side expected, Side actual, Difference difference) {

    /** A mismatch with nothing to say beyond its two sides. */
    public CellMismatch(String label, Span span, Side expected, Side actual) {
        this(label, span, expected, actual, null);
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

    /** A mismatch between two texts. */
    public static CellMismatch ofText(String label, Span span, String expected, String actual) {
        return new CellMismatch(label, span, Side.of(expected), Side.of(actual));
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
