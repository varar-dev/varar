package dev.varar.core;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Table row/cell comparison — port of {@code typescript/packages/core/src/cell-diff.ts}.
 *
 * <p>{@code CellDiff} itself is the verdict for one comparison of one CELL — the atomic value a
 * sensor checks against the document. A cell is a table cell, a header-bound row's cell, or a
 * value captured from a paragraph by an expression parameter; all three land here. {@link
 * #compareRow} produces these for a header-bound row (only the cells the step actually returns
 * are checked), {@link #compareTable} for a whole table (every cell of a positional row, only the
 * returned columns of a record row), and {@code ParamDiff} for inline captures.
 *
 * <p>A step's returned value has no static shape in this hexagonal core (it crosses from
 * user-authored step handlers), so {@code returned} is {@code Object} here and is narrowed via
 * {@code instanceof Map}/{@code instanceof List} — the same duck-typing {@code cell-diff.ts} does
 * with {@code typeof}/{@code Array.isArray}. A returned "row object" is therefore expected as a
 * {@link Map} (keyed by column name); a returned "table" as a {@link List} of {@link List}
 * (positional) or a {@link List} of {@link Map} (keyed by header cell) — mirroring the {@code
 * Map<String, Object>} convention already used for JSON-object-shaped values elsewhere in this
 * port (see {@code JsonWriter}).
 */
public record CellDiff(
        String column,
        Span span,
        String expected,
        String actual,
        boolean ok,
        Object expectedValue,
        Object actualValue,
        boolean formatted) {

    /**
     * The pre-{@code format} raw values ({@code expectedValue}/{@code actualValue}) are
     * populated on the inline-parameter path (where comparison is deep equality over
     * transformed values — see {@link ParamDiff#compareParams}) so adapters can hand them
     * to their test framework's structural differ; {@code formatted} is true when the
     * parameter type's {@code format} rendered {@code actual}, telling adapters to prefer
     * the document-notation display pair over the raw values. Neither is ever serialized
     * into run results or conformance artifacts ({@code Conformance.failureCell} projects
     * only {@code column}/{@code expected}/{@code actual}/{@code span}). This convenience
     * constructor keeps the row/table comparison paths (and their tests) on the original
     * five components, with {@code null} raw values.
     */
    public CellDiff(String column, Span span, String expected, String actual, boolean ok) {
        this(column, span, expected, actual, ok, null, null, false);
    }

    /** One checked column of one header-bound row: the input the comparison needs. */
    public record RowCheck(String column, String value, Span span) {}

    /**
     * Display rules 2–4 of the mismatch-rendering chain (rule 1, the parameter type's
     * {@code format}, applies only on the inline-parameter path — see {@link ParamDiff}):
     * a string as-is, any other primitive/boxed primitive via {@link String#valueOf}, and
     * anything else as a best-effort {@link String#valueOf} — the port-native fallback
     * that is deliberately outside conformance (bundles that pin an object-valued actual
     * must give the parameter type a {@code format}).
     */
    public static String renderCellValue(Object value) {
        if (value instanceof String s) return s;
        return String.valueOf(value);
    }

    /**
     * Compares a row step's returned value against the row's cells. Only columns present on
     * {@code returned} (expected to be a {@link Map}) are checked; the rest are inputs. A
     * non-map return (including {@code null}) checks nothing. A key that is no column, or a
     * map with no column at all, is a {@link ReturnShapeException}.
     */
    public static List<CellDiff> compareRow(Object returned, List<RowCheck> checks) {
        if (!(returned instanceof Map<?, ?> obj)) return List.of();
        checkRecordColumns(obj, checks.stream().map(RowCheck::column).toList(), "");
        List<CellDiff> diffs = new ArrayList<>();
        for (RowCheck check : checks) {
            if (!obj.containsKey(check.column())) continue;
            String actual = renderCellValue(obj.get(check.column()));
            diffs.add(new CellDiff(check.column(), check.span(), check.value(), actual, actual.equals(check.value())));
        }
        return List.copyOf(diffs);
    }

    /**
     * A returned record checks only the columns it has (#114), so its keys must be columns of
     * the table — a misspelt key would otherwise check nothing — and it must have at least one,
     * or it checks nothing at all.
     */
    private static void checkRecordColumns(Map<?, ?> record, List<String> columns, String where) {
        for (Object key : record.keySet()) {
            if (!columns.contains(key)) {
                throw new ReturnShapeException(where + "unknown column \"" + key + "\"");
            }
        }
        if (columns.stream().noneMatch(record::containsKey)) {
            throw new ReturnShapeException(where + "returned no column of the table");
        }
    }

    /**
     * Thrown by the executor when one or more compared cells differ — an inline capture, a table
     * cell, or a header-bound row's cell. Carries
     * the mismatched cells so adapters render/record them.
     */
    public static final class CellMismatchException extends RuntimeException {
        private final List<CellDiff> cells;

        public CellMismatchException(List<CellDiff> cells) {
            super(message(cells));
            this.cells = List.copyOf(cells);
        }

        public List<CellDiff> cells() {
            return cells;
        }

        private static String message(List<CellDiff> cells) {
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < cells.size(); i++) {
                if (i > 0) sb.append("; ");
                CellDiff c = cells.get(i);
                sb.append(c.column())
                        .append(": expected ")
                        .append(c.expected())
                        .append(" but was ")
                        .append(c.actual());
            }
            return sb.toString();
        }
    }

    /** Type-guard helper mirroring {@code isCellMismatchError} in {@code cell-diff.ts}. */
    public static boolean isCellMismatchException(Throwable e) {
        return e instanceof CellMismatchException;
    }

    /**
     * The step returned the wrong TYPE (a non-list where a table was input, a non-string where a
     * doc string was input) or wrong SHAPE (row/column count, a record key that is no
     * column, a record with no column, mixed row forms). An author mistake, not a value diff.
     */
    public static final class ReturnShapeException extends RuntimeException {
        public ReturnShapeException(String message) {
            super(message);
        }
    }

    /**
     * Compares a whole-table step's returned table against the input table (the header row is
     * labels, never compared). {@code returned} may be a {@code List} of {@code List} (data rows,
     * positional), which reproduces every column of every row, or a {@code List} of {@code Map}
     * (keyed by header cell), which checks only the columns each record has — so a table can
     * carry columns for people alone, such as a "why" column, that no step echoes back (#114).
     * Cells compare as exact strings ({@code renderCellValue(value).equals(cellText)}). {@code
     * null} → no checks. Type/shape problems throw {@link ReturnShapeException}, including a
     * record key that is no column and a record with no column at all.
     */
    public static List<CellDiff> compareTable(Object returned, Ast.Table input) {
        if (returned == null) return List.of();
        if (!(returned instanceof List<?> rows)) {
            throw new ReturnShapeException("expected a table (array of rows), got " + typeName(returned));
        }
        List<String> columns = input.header().cells();
        List<Ast.Row> dataRows = input.rows();
        if (rows.size() != dataRows.size()) {
            throw new ReturnShapeException("expected " + dataRows.size() + " row(s), got " + rows.size());
        }
        boolean allArrays = rows.stream().allMatch(r -> r instanceof List<?>);
        boolean allRecords = rows.stream().allMatch(r -> r instanceof Map<?, ?>);
        if (!allArrays && !allRecords) {
            throw new ReturnShapeException("table rows must be all arrays or all objects");
        }
        List<CellDiff> diffs = new ArrayList<>();
        for (int i = 0; i < dataRows.size(); i++) {
            Ast.Row row = dataRows.get(i);
            Object ret = rows.get(i);
            if (allRecords) checkRecordColumns((Map<?, ?>) ret, columns, "row " + i + ": ");
            if (allArrays) {
                List<?> cells = (List<?>) ret;
                if (cells.size() != columns.size()) {
                    throw new ReturnShapeException(
                            "row " + i + ": expected " + columns.size() + " column(s), got " + cells.size());
                }
            }
            for (int j = 0; j < columns.size(); j++) {
                String column = columns.get(j);
                Object actualValue;
                if (allArrays) {
                    actualValue = ((List<?>) ret).get(j);
                } else {
                    Map<?, ?> rec = (Map<?, ?>) ret;
                    if (!rec.containsKey(column)) continue;
                    actualValue = rec.get(column);
                }
                String expected = j < row.cells().size() ? row.cells().get(j) : "";
                String actual = renderCellValue(actualValue);
                Span span = j < row.cellSpans().size() ? row.cellSpans().get(j) : row.span();
                diffs.add(new CellDiff(column, span, expected, actual, actual.equals(expected)));
            }
        }
        return List.copyOf(diffs);
    }

    private static String typeName(Object o) {
        return o.getClass().getSimpleName();
    }
}
