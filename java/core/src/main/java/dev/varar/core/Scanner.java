package dev.varar.core;

import dev.varar.core.Ast.Block;
import dev.varar.core.Ast.Row;
import dev.varar.core.Ast.SegmentOffset;
import dev.varar.core.TableCells.RowCells;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Turns raw Markdown source into a flat list of {@link Block} nodes: headings, paragraphs, list
 * items, blockquotes, fenced code, thematic breaks, tables.
 *
 * <p>Port of {@code typescript/packages/core/src/scanner.ts}. Java's {@code String}/{@code char} are already
 * UTF-16 code-unit indexed (see {@link Span}'s javadoc), so — as with the other core modules —
 * this iterates and slices directly on {@code String}/{@code Matcher} offsets, exactly as {@code
 * scanner.ts} does, with no code-point conversion layer. {@code java.util.regex.Pattern}'s {@code
 * ^}/{@code $} anchors and {@code Matcher.start()}/{@code .end()} land on the same UTF-16 units as
 * JS's regex {@code .index}, confirmed here (see {@code astralParagraphSpanEndOffsetIsUtf16CodeUnits}
 * in {@code ScannerTest}) exactly as every prior module found.
 *
 * <p>The {@code plugins} parameter carried by {@code scanner.ts}'s (and the Python port's) {@code
 * scan} signature is intentionally out of scope here — no scanner plugin is needed by this port
 * yet (mirrors the Python port's Task 5 note); {@link #scan} takes no plugins parameter at all.
 */
public final class Scanner {

    private Scanner() {}

    /**
     * A scanner-line: one line of source between (or before/after) {@code \n} boundaries, plus its
     * start/end offsets in the full source. Package-private — internal to the scanner.
     */
    record RawLine(String text, int startOffset, int endOffset) {}

    private static final Pattern THEMATIC_RE = Pattern.compile("^\\s*([-*_])(\\s*\\1){2,}\\s*$");
    private static final Pattern UL_RE = Pattern.compile("^(\\s*)([-*+])\\s+(.*)$");
    private static final Pattern OL_RE = Pattern.compile("^(\\s*)(\\d+)([.)])\\s+(.*)$");
    private static final Pattern BQ_RE = Pattern.compile("^>\\s?(.*)$");
    private static final Pattern FENCE_RE = Pattern.compile("^(`{3,})\\s*(\\S*)\\s*$");
    private static final Pattern ROW_RE = Pattern.compile("^\\|(.+)\\|\\s*$");
    private static final Pattern DELIM_RE = Pattern.compile("^ {0,3}\\|?\\s*:?-+:?\\s*(\\|\\s*:?-+:?\\s*)*\\|?\\s*$");
    private static final Pattern HEADER_ROW_RE = Pattern.compile("^ {0,3}\\S");
    private static final Pattern HEADING_RE = Pattern.compile("^(#{1,6})\\s+(.*?)(?:\\s+#+)?\\s*$");
    private static final Pattern HEADING_PREFIX_RE = Pattern.compile("^#{1,6}\\s+");
    // ADR 0020: an HTML comment block, as CommonMark has it — it opens on a line starting with
    // `<!--` (up to three spaces in), may interrupt a paragraph, and ends on the line holding
    // `-->` (the end of the source when none does).
    private static final Pattern COMMENT_RE = Pattern.compile("^ {0,3}<!--");

    /** Scans {@code source} into an immutable-content list of {@link Block} nodes. */
    public static List<Block> scan(String source) {
        return scan(source, Span.lineIndex(source));
    }

    /**
     * As {@link #scan(String)}, taking every span from {@code lineStarts}, the {@link
     * Span#lineIndex} of {@code source} the caller already built.
     */
    public static List<Block> scan(String source, Span.LineIndex lineStarts) {
        List<Block> blocks = new ArrayList<>();
        List<RawLine> lines = splitLines(source);

        int i = 0;
        while (i < lines.size()) {
            RawLine line = lines.get(i);
            if (line.text().trim().isEmpty()) {
                i++;
                continue;
            }

            FenceResult fence = tryFence(source, lineStarts, lines, i);
            if (fence != null) {
                blocks.add(fence.fence());
                i = fence.next();
                continue;
            }
            CommentResult comment = tryComment(source, lineStarts, lines, i);
            if (comment != null) {
                blocks.add(comment.comment());
                i = comment.next();
                continue;
            }
            TableResult tableResult = tryTable(lineStarts, lines, i);
            if (tableResult != null) {
                blocks.add(tableResult.table());
                i = tableResult.next();
                continue;
            }
            Block thematic = tryThematicBreak(lineStarts, line);
            if (thematic != null) {
                blocks.add(thematic);
                i++;
                continue;
            }
            BlockquoteResult bqResult = tryBlockquote(lineStarts, lines, i);
            if (bqResult != null) {
                blocks.add(bqResult.quote());
                i = bqResult.next();
                continue;
            }
            Block heading = tryHeading(lineStarts, line);
            if (heading != null) {
                blocks.add(heading);
                i++;
                continue;
            }
            Block listItem = tryListItem(lineStarts, line);
            if (listItem != null) {
                blocks.add(listItem);
                i++;
                continue;
            }
            ParagraphResult paragraphResult = consumeParagraph(source, lineStarts, lines, i);
            Ast.Image image = imageOf(lineStarts, paragraphResult.paragraph());
            blocks.add(image != null ? image : paragraphResult.paragraph());
            i = paragraphResult.next();
        }
        return List.copyOf(blocks);
    }

    private static List<RawLine> splitLines(String source) {
        List<RawLine> out = new ArrayList<>();
        int start = 0;
        int n = source.length();
        for (int i = 0; i < n; i++) {
            if (source.charAt(i) == '\n') {
                out.add(new RawLine(source.substring(start, i), start, i));
                start = i + 1;
            }
        }
        if (start <= n) {
            out.add(new RawLine(source.substring(start), start, n));
        }
        return out;
    }

    private static Block tryThematicBreak(Span.LineIndex lineStarts, RawLine line) {
        if (!THEMATIC_RE.matcher(line.text()).find()) return null;
        return new Ast.ThematicBreak(Span.spanAt(lineStarts, line.startOffset(), line.endOffset()));
    }

    private static Block tryHeading(Span.LineIndex lineStarts, RawLine line) {
        Matcher m = HEADING_RE.matcher(line.text());
        if (!m.find()) return null;
        String hashes = m.group(1);
        String text = m.group(2).trim();
        int level = hashes.length();
        Span span = Span.spanAt(lineStarts, line.startOffset(), line.endOffset());
        return new Ast.Heading(level, text, span);
    }

    private static Block tryListItem(Span.LineIndex lineStarts, RawLine line) {
        Matcher ul = UL_RE.matcher(line.text());
        if (ul.find()) {
            String text = ul.group(3);
            int markerStart = line.startOffset() + ul.group(1).length();
            int markerEnd = markerStart + ul.group(2).length();
            int textStart = line.startOffset() + line.text().indexOf(text);
            return new Ast.ListItem(
                    text,
                    Span.spanAt(lineStarts, line.startOffset(), line.endOffset()),
                    List.of(new SegmentOffset(0, textStart)),
                    false,
                    Span.spanAt(lineStarts, markerStart, markerEnd));
        }
        Matcher ol = OL_RE.matcher(line.text());
        if (ol.find()) {
            String text = ol.group(4);
            int markerStart = line.startOffset() + ol.group(1).length();
            int markerEnd = markerStart + ol.group(2).length() + ol.group(3).length();
            int textStart = line.startOffset() + line.text().indexOf(text);
            return new Ast.ListItem(
                    text,
                    Span.spanAt(lineStarts, line.startOffset(), line.endOffset()),
                    List.of(new SegmentOffset(0, textStart)),
                    true,
                    Span.spanAt(lineStarts, markerStart, markerEnd));
        }
        return null;
    }

    private record BlockquoteResult(Ast.Blockquote quote, int next) {}

    private static BlockquoteResult tryBlockquote(Span.LineIndex lineStarts, List<RawLine> lines, int startIdx) {
        RawLine first = lines.get(startIdx);
        Matcher m = BQ_RE.matcher(first.text());
        if (!m.find()) return null;

        // Each quoted line drops its `> ` prefix — block structure, not text — so
        // the joined text needs one segment entry per line to map back to source.
        String firstSegment = m.group(1);
        List<String> segments = new ArrayList<>();
        segments.add(firstSegment);
        List<SegmentOffset> segmentMap = new ArrayList<>();
        segmentMap.add(new SegmentOffset(0, first.startOffset() + first.text().indexOf(firstSegment)));
        int joinedTextOffset = firstSegment.length();

        int i = startIdx + 1;
        int endOffset = first.endOffset();
        while (i < lines.size()) {
            RawLine ln = lines.get(i);
            Matcher next = BQ_RE.matcher(ln.text());
            if (!next.find()) break;
            String segment = next.group(1);
            joinedTextOffset += 1; // newline separator
            segmentMap.add(new SegmentOffset(
                    joinedTextOffset, ln.startOffset() + ln.text().indexOf(segment)));
            segments.add(segment);
            joinedTextOffset += segment.length();
            endOffset = ln.endOffset();
            i++;
        }
        Ast.Blockquote quote = new Ast.Blockquote(
                String.join("\n", segments), Span.spanAt(lineStarts, first.startOffset(), endOffset), segmentMap);
        return new BlockquoteResult(quote, i);
    }

    private record ParagraphResult(Ast.Paragraph paragraph, int next) {}

    /**
     * ADR 0023: a paragraph that is nothing but one image. The destination has no whitespace or
     * parentheses (or sits in {@code <…>}); the optional title is in double or single quotes. A
     * paragraph with anything else in it stays a paragraph.
     */
    private static final Pattern IMAGE_RE = Pattern.compile(
            "^!\\[([^\\]]*)\\]\\(\\s*(<[^<>]*>|[^\\s()<>]+)(?:\\s+(?:\"([^\"]*)\"|'([^']*)'))?\\s*\\)$");

    private static Ast.Image imageOf(Span.LineIndex lineStarts, Ast.Paragraph paragraph) {
        String text = paragraph.text().trim();
        Matcher m = IMAGE_RE.matcher(text);
        if (!m.matches()) return null;
        String written = m.group(2);
        boolean angled = written.startsWith("<");
        String target = angled ? written.substring(1, written.length() - 1) : written;
        int start = paragraph.span().startOffset() + paragraph.text().indexOf(text) + m.start(2) + (angled ? 1 : 0);
        String title = m.group(3) != null ? m.group(3) : m.group(4);
        return new Ast.Image(
                paragraph.span(), m.group(1), target, Span.spanAt(lineStarts, start, start + target.length()), title);
    }

    private static ParagraphResult consumeParagraph(
            String source, Span.LineIndex lineStarts, List<RawLine> lines, int startIdx) {
        RawLine first = lines.get(startIdx);
        int endIdx = startIdx;
        while (endIdx + 1 < lines.size()) {
            int candidateIdx = endIdx + 1;
            RawLine candidate = lines.get(candidateIdx);
            if (candidate.text().trim().isEmpty()) break;
            if (startsAnotherBlock(candidate.text())) break;
            if (ROW_RE.matcher(candidate.text()).find()) break;
            if (startsTable(lines, candidateIdx)) break;
            endIdx++;
        }
        RawLine last = lines.get(endIdx);
        int startOffset = first.startOffset();
        int endOffset = last.endOffset();
        Ast.Paragraph paragraph = new Ast.Paragraph(
                source.substring(startOffset, endOffset),
                Span.spanAt(lineStarts, startOffset, endOffset),
                List.of(new SegmentOffset(0, startOffset)));
        return new ParagraphResult(paragraph, endIdx + 1);
    }

    /** True when {@code text} opens a block that ends a paragraph or a table without a blank line. */
    private static boolean startsAnotherBlock(String text) {
        return HEADING_PREFIX_RE.matcher(text).find()
                || UL_RE.matcher(text).find()
                || OL_RE.matcher(text).find()
                || BQ_RE.matcher(text).find()
                || FENCE_RE.matcher(text).find()
                || THEMATIC_RE.matcher(text).find()
                || COMMENT_RE.matcher(text).find();
    }

    private record CommentResult(Ast.Comment comment, int next) {}

    private static CommentResult tryComment(
            String source, Span.LineIndex lineStarts, List<RawLine> lines, int startIdx) {
        RawLine start = lines.get(startIdx);
        if (!COMMENT_RE.matcher(start.text()).find()) return null;
        int open = start.startOffset() + start.text().indexOf("<!--") + 4;
        int i = startIdx;
        int close = -1;
        while (i < lines.size()) {
            RawLine ln = lines.get(i);
            int from = i == startIdx ? open - ln.startOffset() : 0;
            int at = ln.text().indexOf("-->", from);
            if (at >= 0) {
                close = ln.startOffset() + at;
                break;
            }
            i++;
        }
        RawLine last = lines.get(Math.min(i, lines.size() - 1));
        // Anything after `-->` on its line still belongs to the block; it makes the content more
        // than tags, so the text keeps it.
        String text = close >= 0
                ? source.substring(open, close) + source.substring(close + 3, last.endOffset())
                : source.substring(open, last.endOffset());
        Ast.Comment comment = new Ast.Comment(text, Span.spanAt(lineStarts, start.startOffset(), last.endOffset()));
        return new CommentResult(comment, i + 1);
    }

    private record FenceResult(Ast.Fence fence, int next) {}

    private static FenceResult tryFence(String source, Span.LineIndex lineStarts, List<RawLine> lines, int startIdx) {
        RawLine start = lines.get(startIdx);
        Matcher open = FENCE_RE.matcher(start.text());
        if (!open.find()) return null;
        String fenceMarker = open.group(1);
        String info = open.group(2).trim();

        int i = startIdx + 1;
        Integer bodyStart = null;
        Integer bodyEnd = null;
        int endOffset = start.endOffset();
        while (i < lines.size()) {
            RawLine ln = lines.get(i);
            Matcher close = FENCE_RE.matcher(ln.text());
            if (close.find() && close.group(1).length() >= fenceMarker.length()) {
                endOffset = ln.endOffset();
                break;
            }
            if (bodyStart == null) bodyStart = ln.startOffset();
            bodyEnd = ln.endOffset() + 1; // include the newline that separates from the next line
            i++;
        }
        // A trailing +1 on the last line's endOffset can overshoot source.length() when an
        // unclosed fence runs to end-of-input with no final newline. JS's String.slice clamps an
        // out-of-range end argument internally, so clamping here reproduces the same body TEXT JS
        // would produce (the full remaining tail, not an empty string). It does NOT reproduce JS's
        // bodySpan.endOffset/endCol for this case: JS's spanFromOffsets does not clamp its
        // endOffset argument, so JS's real (unclamped) span endpoint is an out-of-range value —
        // itself just an artifact of charCodeAt returning NaN for out-of-range access (never
        // equal to '\n', so the line/col loop increments once more), not a documented contract.
        // We deliberately don't chase that OOB quirk here: no conformance bundle exercises an
        // unclosed fence with no trailing newline, so this divergence has no observable effect
        // today, and replicating it would mean engineering a fragile OOB-quirk mechanism for a
        // bug nobody observes. Clamping avoids a StringIndexOutOfBoundsException; nothing more.
        int clampedBodyEnd = bodyEnd == null ? 0 : Math.min(bodyEnd, source.length());
        String body = (bodyStart != null && bodyEnd != null) ? source.substring(bodyStart, clampedBodyEnd) : "";
        int fallbackOffset = start.endOffset();
        Span bodySpan = Span.spanAt(
                lineStarts,
                bodyStart != null ? bodyStart : fallbackOffset,
                bodyEnd != null ? clampedBodyEnd : fallbackOffset);
        Ast.Fence fenceBlock =
                new Ast.Fence(Span.spanAt(lineStarts, start.startOffset(), endOffset), info, body, bodySpan);
        return new FenceResult(fenceBlock, i + 1);
    }

    private record TableResult(Ast.Table table, int next) {}

    /**
     * True when the line at {@code idx} is a table header: a delimiter row follows it. GFM makes the
     * outer pipes of both optional. Without them the delimiter row still needs a pipe and as many
     * columns as the header, so that text above a {@code ---} is not taken for a table.
     */
    private static boolean startsTable(List<RawLine> lines, int idx) {
        if (idx + 1 >= lines.size()) return false;
        String header = lines.get(idx).text();
        String delimiter = lines.get(idx + 1).text();
        if (!DELIM_RE.matcher(delimiter).find() || delimiter.indexOf('|') < 0) return false;
        if (!HEADER_ROW_RE.matcher(header).find()) return false;
        if (startsAnotherBlock(header) || startsAnotherBlock(delimiter)) return false;
        if (ROW_RE.matcher(header).find() && ROW_RE.matcher(delimiter).find()) return true;
        return TableCells.columnCount(header) == TableCells.columnCount(delimiter);
    }

    /**
     * A table's body runs to a blank line or the start of another block, per GFM: any other line is a
     * row, whatever pipes it has (#250).
     */
    private static TableResult tryTable(Span.LineIndex lineStarts, List<RawLine> lines, int startIdx) {
        if (!startsTable(lines, startIdx)) return null;
        RawLine headerLine = lines.get(startIdx);
        RawLine delimLine = lines.get(startIdx + 1);

        RowCells headerParsed = TableCells.parseRowCells(headerLine.text(), headerLine.startOffset(), lineStarts);
        Row header = new Row(
                headerParsed.cells(),
                headerParsed.cellSpans(),
                Span.spanAt(lineStarts, headerLine.startOffset(), headerLine.endOffset()));

        List<Row> rows = new ArrayList<>();
        int i = startIdx + 2;
        while (i < lines.size()) {
            RawLine ln = lines.get(i);
            if (ln.text().trim().isEmpty() || startsAnotherBlock(ln.text())) break;
            RowCells parsed = TableCells.parseRowCells(ln.text(), ln.startOffset(), lineStarts);
            rows.add(new Row(
                    parsed.cells(), parsed.cellSpans(), Span.spanAt(lineStarts, ln.startOffset(), ln.endOffset())));
            i++;
        }
        Row lastRow = rows.isEmpty() ? null : rows.get(rows.size() - 1);
        int endOffset = lastRow != null ? lastRow.span().endOffset() : delimLine.endOffset();
        Ast.Table table = new Ast.Table(Span.spanAt(lineStarts, headerLine.startOffset(), endOffset), header, rows);
        return new TableResult(table, i);
    }
}
