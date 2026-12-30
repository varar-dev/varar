package dev.varar.core;

import java.util.List;

/**
 * AST node types produced by the parser/structurer — a direct port of
 * {@code typescript/packages/core/src/ast.ts} (type definitions only; that file carries no logic).
 *
 * <p>All node types are nested inside this single class rather than declared as
 * top-level types, one per file. Java allows only one public top-level type per
 * file (its name must match the file name), but every node here needs to be
 * {@code public} — later ports (the {@code var} facade, {@code varar-junit},
 * {@code varar-runner}) live in other packages and must reference {@link Block},
 * {@link Doc}, etc. directly. Nesting them as {@code public static} members of
 * {@code Ast} satisfies both constraints in one file, keeps a reviewable
 * module-for-module mapping with {@code ast.ts}, and avoids a dozen near-empty
 * one-record files for what is a pure-data module.
 *
 * <p>Every record with a {@code List} field defensively copies it into an
 * unmodifiable view via a compact canonical constructor ({@link List#copyOf}), so
 * the AST is immutable regardless of what a caller passes in — TS enforces this
 * with {@code readonly}/{@code ReadonlyArray}; Java records give no such guarantee
 * for reference-typed fields without doing it explicitly.
 */
public final class Ast {

    private Ast() {}

    /**
     * Maps a block-text offset to its source offset. Block text is the raw
     * source minus BLOCK markers only (list bullets, blockquote {@code >}
     * prefixes), so a paragraph or list item has a single entry and a
     * blockquote one entry per quoted line. Inline markup is never stripped.
     */
    public record SegmentOffset(int textOffset, int sourceOffset) {}

    /**
     * A markdown block node, as matched by the structurer. The closed set of
     * variants below is the full union — exhaustive {@code switch} pattern
     * matching over {@code Block} replaces TS's {@code kind}-discriminated union
     * narrowing, with the compiler enforcing exhaustiveness.
     */
    public sealed interface Block
            permits Heading, Paragraph, ListItem, Blockquote, Table, Fence, Image, ThematicBreak, Comment {}

    /** A markdown heading ({@code #}..{@code ######}); {@code level} is 1-6. */
    public record Heading(int level, String text, Span span) implements Block {}

    /** A markdown paragraph. */
    public record Paragraph(String text, Span span, List<SegmentOffset> segmentMap) implements Block {
        public Paragraph {
            segmentMap = List.copyOf(segmentMap);
        }
    }

    /** A single list item ({@code -}/{@code *} or numbered). */
    public record ListItem(String text, Span span, List<SegmentOffset> segmentMap, boolean ordered, Span markerSpan)
            implements Block {
        public ListItem {
            segmentMap = List.copyOf(segmentMap);
        }
    }

    /** A markdown blockquote ({@code >}). */
    public record Blockquote(String text, Span span, List<SegmentOffset> segmentMap) implements Block {
        public Blockquote {
            segmentMap = List.copyOf(segmentMap);
        }
    }

    /** One row of a table: {@code cells} and {@code cellSpans} are parallel, same-length lists. */
    public record Row(List<String> cells, List<Span> cellSpans, Span span) {
        public Row {
            cells = List.copyOf(cells);
            cellSpans = List.copyOf(cellSpans);
        }
    }

    /**
     * Marker union of the block kinds that may appear as a {@link Doc}
     * orphan attachment — mirrors the TS union type {@code Table | Fence}
     * (ast.ts:79-84).
     */
    public sealed interface TableOrFence permits Table, Fence, Image {}

    /** A markdown table: a header {@link Row} plus zero or more data rows. */
    public record Table(Span span, Row header, List<Row> rows) implements Block, TableOrFence {
        public Table {
            rows = List.copyOf(rows);
        }
    }

    /** A fenced code block; {@code info} is the text after the opening fence (e.g. a language tag). */
    public record Fence(Span span, String info, String body, Span bodySpan) implements Block, TableOrFence {}

    /**
     * A paragraph that is nothing but one image (ADR 0023): the slot of the step before it. {@code
     * target} is the destination as written, without {@code <…>}; {@code targetSpan} is where it
     * sits in the source. {@code title} is null when the image has none.
     */
    public record Image(Span span, String alt, String target, Span targetSpan, String title)
            implements Block, TableOrFence {}

    /** A thematic break ({@code ---}/{@code ***}/{@code ___}). */
    public record ThematicBreak(Span span) implements Block {}

    /**
     * An HTML comment block (ADR 0020): a line that starts with {@code <!--} (after up to three
     * spaces) opens it, and the line holding {@code -->} ends it, as in CommonMark. It is not
     * prose, not a delimiter, and never part of a neighbouring paragraph. {@code text} is what
     * sits between {@code <!--} and {@code -->}.
     */
    public record Comment(String text, Span span) implements Block {}

    /** What a {@link TagComment} tags, decided by the block after it (ADR 0020). */
    public enum TagTarget {
        /** It sits above the oath's first heading, so every example carries it. */
        OATH,
        /** The heading after it, with its subsections. */
        SECTION,
        /** The candidate after it. */
        EXAMPLE,
        /** Anything else followed it, or nothing did. */
        NOTHING
    }

    /**
     * A comment whose whole content is {@code @name} tokens (ADR 0020), and what the block after
     * it made it tag. {@code example} is the tagged candidate's index in {@link Doc#examples} when
     * {@code target} is {@link TagTarget#EXAMPLE}, {@code null} otherwise.
     */
    public record TagComment(List<String> tags, Span span, TagTarget target, Integer example) {
        public TagComment {
            tags = List.copyOf(tags);
        }
    }

    /**
     * One matched example.
     *
     * @param scopeStack the chain of heading texts above this block, outer→inner.
     *     An example directly at file scope (no enclosing heading) has an empty
     *     stack. The runtime turns this into nested {@code describe} calls.
     * @param body always non-empty. First entry is the candidate primary block
     *     (paragraph / list_item / blockquote). Any trailing tables or fences are
     *     appended by the structurer so the planner can attach them to the last
     *     matched step.
     * @param precededByDelimiter true when a heading or thematic break ({@code
     *     ---}) sits between this candidate and the previous one — i.e. a
     *     syntactic delimiter separates them (also true for the first candidate).
     *     The planner uses it to decide grouping: a matching candidate with this
     *     true always starts a new example; with it false, the candidate joins
     *     the open example only when the candidate before it leaves it open. See
     *     ADR 0012 and ADR 0022.
     * @param tags the tags this candidate carries (ADR 0020): its own tag comment's, its
     *     enclosing sections', and the oath's — sorted, de-duplicated.
     */
    public record Example(
            List<String> scopeStack, Span span, List<Block> body, boolean precededByDelimiter, List<String> tags) {
        public Example {
            scopeStack = List.copyOf(scopeStack);
            body = List.copyOf(body);
            tags = List.copyOf(tags);
        }

        /** An untagged candidate. */
        public Example(List<String> scopeStack, Span span, List<Block> body, boolean precededByDelimiter) {
            this(scopeStack, span, body, precededByDelimiter, List.of());
        }
    }

    /**
     * A parsed source file: its matched examples, any table/fence blocks not attached to one, and
     * every heading in source order (the same {@link Heading} blocks the scanner produced), so a
     * reference resolver can tell when two headings share an anchor (ADR 0016), and every tag
     * comment, in order, with what it tags (ADR 0020).
     */
    public record Doc(
            String path,
            String source,
            List<Example> examples,
            List<TableOrFence> orphanAttachments,
            List<Heading> headings,
            List<TagComment> tagComments) {
        public Doc {
            examples = List.copyOf(examples);
            orphanAttachments = List.copyOf(orphanAttachments);
            headings = List.copyOf(headings);
            tagComments = List.copyOf(tagComments);
        }

        /** A document with no tag comments. */
        public Doc(
                String path,
                String source,
                List<Example> examples,
                List<TableOrFence> orphanAttachments,
                List<Heading> headings) {
            this(path, source, examples, orphanAttachments, headings, List.of());
        }
    }
}
