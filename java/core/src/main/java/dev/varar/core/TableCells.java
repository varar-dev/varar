package dev.varar.core;

import java.util.ArrayList;
import java.util.List;

/**
 * Parses a Markdown/Gherkin table row line ({@code | a | b |}) into trimmed cell text plus the
 * source span of each cell's trimmed text.
 *
 * <p>Port of {@code typescript/packages/core/src/table-cells.ts}. Java's {@code String}/{@code char} are already
 * UTF-16 code-unit indexed (see {@link Span}'s javadoc), so — unlike the Python port ({@code
 * var_core/table_cells.py}), which must reconstruct UTF-16 offsets from its code-point-indexed
 * strings — this iterates and slices directly on {@code String} offsets, exactly as {@code
 * table-cells.ts} does.
 */
public final class TableCells {

    private TableCells() {}

    /** {@code cells} and {@code cellSpans} are parallel, same-length lists. */
    public record RowCells(List<String> cells, List<Span> cellSpans) {
        public RowCells {
            cells = List.copyOf(cells);
            cellSpans = List.copyOf(cellSpans);
        }
    }

    /**
     * Splits a {@code | a | b |} table row into trimmed cells and the source span of each cell's
     * trimmed text. The outer pipes and any indentation are optional, per GFM.
     * {@code lineStartOffset} is the row's start offset in {@code source}.
     */
    public static RowCells parseRowCells(String lineText, int lineStartOffset, String source) {
        return parseRowCells(lineText, lineStartOffset, Span.lineIndex(source));
    }

    /**
     * As {@link #parseRowCells(String, int, String)}, taking the cell spans from {@code
     * lineStarts}, the {@link Span#lineIndex} of the source the row is in.
     */
    public static RowCells parseRowCells(String lineText, int lineStartOffset, Span.LineIndex lineStarts) {
        int innerStart = innerStart(lineText);
        String inner = lineText.substring(innerStart, innerEnd(lineText, innerStart));
        List<String> cells = new ArrayList<>();
        List<Span> cellSpans = new ArrayList<>();
        int cursor = 0;
        for (String seg : splitOnPipe(inner)) {
            String trimmed = seg.strip();
            int leading = seg.length() - seg.stripLeading().length();
            int absStart = lineStartOffset + innerStart + cursor + leading;
            cells.add(trimmed);
            cellSpans.add(Span.spanAt(lineStarts, absStart, absStart + trimmed.length()));
            cursor += seg.length() + 1; // +1 for the '|' delimiter
        }
        return new RowCells(cells, cellSpans);
    }

    /** The number of cells {@link #parseRowCells} finds in {@code lineText}. */
    static int columnCount(String lineText) {
        int innerStart = innerStart(lineText);
        return splitOnPipe(lineText.substring(innerStart, innerEnd(lineText, innerStart)))
                .size();
    }

    /** The offset just after the indentation and the leading pipe, if the row has one. */
    private static int innerStart(String lineText) {
        int start = lineText.length() - lineText.stripLeading().length();
        return lineText.startsWith("|", start) ? start + 1 : start;
    }

    /** The offset of the trailing pipe, or of the end of the text when the row has none. */
    private static int innerEnd(String lineText, int innerStart) {
        int end = Math.max(innerStart, lineText.stripTrailing().length());
        return end > innerStart && lineText.charAt(end - 1) == '|' ? end - 1 : end;
    }

    /**
     * Splits {@code text} on {@code '|'}, mirroring JavaScript's {@code String.prototype.split}:
     * unlike {@link String#split}, it never drops trailing empty segments.
     */
    private static List<String> splitOnPipe(String text) {
        List<String> parts = new ArrayList<>();
        int start = 0;
        for (int i = 0; i < text.length(); i++) {
            if (text.charAt(i) == '|') {
                parts.add(text.substring(start, i));
                start = i + 1;
            }
        }
        parts.add(text.substring(start));
        return parts;
    }
}
