package dev.varar.core;

/**
 * A source position/range, anchored to UTF-16 code-unit offsets into a source
 * string (1-based line/column, matching editor conventions).
 *
 * <p>Port of {@code typescript/packages/core/src/span.ts}. Java's {@code String}/{@code char}
 * are already UTF-16 code-unit indexed — like JavaScript, and unlike Python —
 * so, unlike the Python port, no code-point/UTF-16 conversion layer is needed
 * here: {@code startOffset}/{@code endOffset} are plain {@code String} offsets
 * throughout.
 */
public record Span(int startOffset, int endOffset, int startLine, int startCol, int endLine, int endCol) {

    /** A line/column position (1-based), as returned by {@link #lineCol}. */
    public record LineCol(int line, int col) {}

    /**
     * The offset at which each line of a source starts, ascending; entry 0 is always 0. Built once
     * per source ({@link #lineIndex}) so that every span taken from it costs a binary search
     * instead of a walk from the first character — a walk per span made parsing quadratic in the
     * length of the oath (varar-dev/varar#130).
     */
    public static final class LineIndex {
        private final int[] starts;

        private LineIndex(int[] starts) {
            this.starts = starts;
        }

        /** Number of lines in the indexed source (at least 1). */
        public int lineCount() {
            return starts.length;
        }

        /** Offset at which the 1-based {@code line} starts. */
        public int lineStart(int line) {
            return starts[line - 1];
        }

        /**
         * 1-based line and column of {@code offset}: the last line starting at or before it. A
         * newline belongs to the line it ends, so the offset just past it is column 1 of the next
         * line. Offsets outside the source extrapolate (before it: line 1, column 1; past it: on
         * the last line), as the TypeScript reference does.
         */
        public LineCol lineCol(int offset) {
            int lo = 0;
            int hi = starts.length - 1;
            while (lo < hi) {
                int mid = (lo + hi + 1) >>> 1;
                if (starts[mid] <= offset) lo = mid;
                else hi = mid - 1;
            }
            return new LineCol(lo + 1, Math.max(offset, 0) - starts[lo] + 1);
        }
    }

    /** Indexes the line starts of {@code source}, once, for any number of {@link #spanAt} calls. */
    public static LineIndex lineIndex(String source) {
        int count = 1;
        for (int i = source.indexOf('\n'); i != -1; i = source.indexOf('\n', i + 1)) count++;
        int[] starts = new int[count];
        int n = 1;
        for (int i = source.indexOf('\n'); i != -1; i = source.indexOf('\n', i + 1)) starts[n++] = i + 1;
        return new LineIndex(starts);
    }

    /** The {@link Span} of {@code [startOffset, endOffset)} in the source {@code lines} indexes. */
    public static Span spanAt(LineIndex lines, int startOffset, int endOffset) {
        LineCol start = lines.lineCol(startOffset);
        LineCol end = lines.lineCol(endOffset);
        return new Span(startOffset, endOffset, start.line(), start.col(), end.line(), end.col());
    }

    /**
     * Computes a {@link Span} for {@code [startOffset, endOffset)} into {@code source}, which nobody
     * has indexed. Anything taking more than a handful of spans from the same source should build a
     * {@link #lineIndex} once and call {@link #spanAt}.
     */
    public static Span spanFromOffsets(String source, int startOffset, int endOffset) {
        return spanAt(lineIndex(source), startOffset, endOffset);
    }

    /** Computes the 1-based (line, col) at {@code offset} (a UTF-16 code-unit index) into {@code source}. */
    public static LineCol lineCol(String source, int offset) {
        return lineIndex(source).lineCol(offset);
    }
}
