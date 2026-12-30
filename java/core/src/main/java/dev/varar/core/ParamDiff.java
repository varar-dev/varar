package dev.varar.core;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.function.Function;

/**
 * Parameter comparison — port of {@code typescript/packages/core/src/param-diff.ts}.
 *
 * <p>Used by the executor to compare a sensor's returned inline actuals against the values
 * captured from the document.
 */
public final class ParamDiff {

    private ParamDiff() {}

    /**
     * One side of a parameter mismatch: the parameter type's {@code format} when it has one
     * (document notation — the only rendering conformance can pin), then the shared
     * string/primitive chain ({@link CellDiff#renderCellValue}), marked as a fallback. A throwing formatter falls through rather than masking the
     * real mismatch.
     */
    private static CellMismatch.Side side(Object value, Function<Object, String> format) {
        if (format != null) {
            try {
                return new CellMismatch.Side(value, format.apply(value));
            } catch (RuntimeException e) {
                // fall through to the generic rendering
            }
        }
        return new CellMismatch.Side(value, CellDiff.renderCellValue(value), true);
    }

    /** As {@link #compareParams(List, List, List, List, List)} with no display formatters. */
    public static List<CellMismatch> compareParams(
            List<?> returned, List<?> expected, List<Span> paramSpans, List<String> sourceTexts) {
        return compareParams(returned, expected, paramSpans, sourceTexts, null);
    }

    /**
     * Compares {@code returned} against {@code expected} (the captured arguments), producing one
     * {@link CellMismatch} per parameter that differs. {@code sourceTexts} is the matched text at each parameter's
     * span (used as the diff's {@code expected} display); {@code paramSpans} anchors each cell to
     * the .md source. {@code formats} carries each parameter type's display formatter ({@code
     * null} entries — or a {@code null} list — when a type has none), used only to render the
     * display strings, never for the verdict. {@code expected}, {@code paramSpans}, {@code
     * sourceTexts}, and {@code formats} align 1:1 with {@code returned}; the caller validates
     * length first. Each side carries the value that was compared, for adapters (see {@link
     * CellMismatch.Side}).
     *
     * <p>Structural equality is {@link Objects#equals}: for this codebase's immutable {@code
     * List}/{@code Map}-based values, {@code equals} already compares element-by-element/
     * entry-by-entry recursively — the same semantics as TS's hand-rolled {@code deepEqual}
     * (which exists only because plain JS objects/arrays don't have structural {@code ==}).
     */
    public static List<CellMismatch> compareParams(
            List<?> returned,
            List<?> expected,
            List<Span> paramSpans,
            List<String> sourceTexts,
            List<Function<Object, String>> formats) {
        List<CellMismatch> diffs = new ArrayList<>();
        for (int i = 0; i < expected.size(); i++) {
            if (Objects.equals(returned.get(i), expected.get(i))) continue;
            Function<Object, String> format = formats != null && i < formats.size() ? formats.get(i) : null;
            CellMismatch.Side expectedSide = i < sourceTexts.size()
                    ? new CellMismatch.Side(expected.get(i), sourceTexts.get(i))
                    : side(expected.get(i), format);
            CellMismatch.Side actual = side(returned.get(i), format);
            // A text the type's format wrote is in the oath's notation (ADR 0024).
            diffs.add(new CellMismatch("cell " + (i + 1), paramSpans.get(i), expectedSide, actual)
                    .withReplacement(actual.fallback() ? null : actual.text()));
        }
        return List.copyOf(diffs);
    }
}
