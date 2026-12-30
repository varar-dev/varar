package dev.varar.core;

import java.util.ArrayList;
import java.util.List;
import java.util.TreeSet;
import java.util.regex.Pattern;

/**
 * Groups the flat {@link Scanner#scan} output into {@link Ast.Example}s, tracking a heading scope
 * stack as it walks the blocks.
 *
 * <p>Port of {@code typescript/packages/core/src/structurer.ts}. Every paragraph / list item / blockquote becomes
 * a candidate example. The names come later (the planner takes the first sentence). Headings are
 * scope markers: they wrap whatever candidate blocks fall under them into nested {@code describe}
 * groups at runtime.
 *
 * <p>Tables and fences immediately following a candidate (with no intervening heading or thematic
 * break) attach to that candidate's body so the planner can hand them to the last matched step.
 * Otherwise they're orphans, collected into {@link Ast.Doc#orphanAttachments}.
 *
 * <p>This is pure syntax — it does NOT decide where one example ends and the next begins. Instead
 * each candidate records {@link Ast.Example#precededByDelimiter} (a heading or {@code ---} sits
 * before it), and the planner groups adjacent matching candidates into examples using that flag,
 * which candidates match a step, and what each candidate is and ends with. See ADR 0012 and ADR
 * 0022.
 */
public final class Structurer {

    private Structurer() {}

    /** One entry of the heading scope stack: a heading's level, its text and its section's tags. */
    private record ScopeEntry(int level, String text, List<String> tags) {}

    /**
     * A tag name (ADR 0020): lower-case letters, digits and hyphens, not starting with a hyphen.
     * The same rule names a group.
     */
    private static final Pattern TAG_TOKEN = Pattern.compile("^@([a-z0-9][a-z0-9-]*)$");

    private static final Pattern WHITESPACE = Pattern.compile("\\s+", Pattern.UNICODE_CHARACTER_CLASS);

    /**
     * The tags of a comment whose WHOLE content is {@code @name} tokens separated by whitespace,
     * or {@code null} for any other comment — which is simply ignored.
     */
    public static List<String> tagsOf(String commentText) {
        String trimmed = commentText.strip();
        if (trimmed.isEmpty()) return null;
        List<String> tags = new ArrayList<>();
        for (String token : WHITESPACE.split(trimmed)) {
            java.util.regex.Matcher m = TAG_TOKEN.matcher(token);
            if (!m.matches()) return null;
            tags.add(m.group(1));
        }
        return List.copyOf(tags);
    }

    /** The sorted, de-duplicated union of {@code lists}. */
    @SafeVarargs
    static List<String> union(List<String>... lists) {
        TreeSet<String> all = new TreeSet<>();
        for (List<String> list : lists) all.addAll(list);
        return List.copyOf(all);
    }

    /** A tag comment waiting for the block after it to say what it tags. */
    private record PendingTags(List<String> tags, Span span) {}

    /**
     * The structurer's tag-comment bookkeeping: the comment waiting to settle and every settled
     * one. Local to one {@link #structure} call.
     */
    private static final class TagState {
        final List<Ast.TagComment> tagComments = new ArrayList<>();
        PendingTags pending;

        List<String> settle(Ast.TagTarget target, Integer example) {
            if (pending == null) return List.of();
            PendingTags p = pending;
            pending = null;
            tagComments.add(new Ast.TagComment(p.tags(), p.span(), target, example));
            return p.tags();
        }
    }

    /** Groups {@code blocks} (as scanned from {@code source}) into a {@link Ast.Doc}. */
    public static Ast.Doc structure(String path, String source, List<Ast.Block> blocks) {
        return structure(path, source, blocks, Span.lineIndex(source));
    }

    /**
     * As {@link #structure(String, String, List)}, taking spans from {@code lineStarts}, the {@link
     * Span#lineIndex} of {@code source} the caller already built.
     */
    public static Ast.Doc structure(String path, String source, List<Ast.Block> blocks, Span.LineIndex lineStarts) {
        List<Ast.Example> examples = new ArrayList<>();
        List<Ast.TableOrFence> orphanAttachments = new ArrayList<>();
        List<Ast.Heading> headings = new ArrayList<>();
        List<ScopeEntry> scopeStack = new ArrayList<>();
        TagState tagState = new TagState();
        // Tags on the whole oath: a tag comment above its first heading.
        List<String> oathTags = List.of();
        int lastExampleIdx = -1;
        boolean attachmentOpen = false;
        // A heading or thematic break seen since the previous candidate — the next candidate is
        // then delimiter-preceded. Starts true so the first candidate in the file counts as
        // delimiter-preceded (nothing to merge into).
        boolean delimiterPending = true;

        for (Ast.Block block : blocks) {
            // A tag comment followed by a table, a fence or a `---` tags nothing.
            if (block instanceof Ast.Table
                    || block instanceof Ast.Fence
                    || block instanceof Ast.Image
                    || block instanceof Ast.ThematicBreak) {
                tagState.settle(Ast.TagTarget.NOTHING, null);
            }
            if (block instanceof Ast.Comment comment) {
                // Not prose, not a delimiter: it leaves the open example and any attachment window
                // as they were. Only a tag comment means anything.
                if (tagState.pending != null) tagState.settle(Ast.TagTarget.NOTHING, null);
                List<String> tags = tagsOf(comment.text());
                if (tags != null) tagState.pending = new PendingTags(tags, comment.span());
            } else if (block instanceof Ast.Heading heading) {
                List<String> sectionTags = List.of();
                if (tagState.pending != null) {
                    if (headings.isEmpty()) oathTags = union(oathTags, tagState.settle(Ast.TagTarget.OATH, null));
                    else sectionTags = tagState.settle(Ast.TagTarget.SECTION, null);
                }
                headings.add(heading);
                // Pop deeper-or-equal-level entries before pushing the new heading.
                while (!scopeStack.isEmpty()
                        && scopeStack.get(scopeStack.size() - 1).level() >= heading.level()) {
                    scopeStack.remove(scopeStack.size() - 1);
                }
                scopeStack.add(new ScopeEntry(heading.level(), heading.text(), sectionTags));
                attachmentOpen = false;
                delimiterPending = true;
            } else if (block instanceof Ast.Paragraph
                    || block instanceof Ast.ListItem
                    || block instanceof Ast.Blockquote) {
                Span blockSpan = spanOf(block);
                List<String> own = tagState.settle(Ast.TagTarget.EXAMPLE, examples.size());
                List<String> tags = new ArrayList<>(oathTags);
                for (ScopeEntry entry : scopeStack) tags.addAll(entry.tags());
                tags.addAll(own);
                examples.add(new Ast.Example(
                        scopeTexts(scopeStack), blockSpan, List.of(block), delimiterPending, union(tags)));
                lastExampleIdx = examples.size() - 1;
                attachmentOpen = true;
                delimiterPending = false;
            } else if (block instanceof Ast.TableOrFence attachment) {
                if (attachmentOpen && lastExampleIdx >= 0) {
                    Ast.Example prev = examples.get(lastExampleIdx);
                    Span blockSpan = spanOf(block);
                    Span span = Span.spanAt(lineStarts, prev.span().startOffset(), blockSpan.endOffset());
                    List<Ast.Block> body = new ArrayList<>(prev.body());
                    body.add(block);
                    examples.set(
                            lastExampleIdx,
                            new Ast.Example(prev.scopeStack(), span, body, prev.precededByDelimiter(), prev.tags()));
                } else {
                    orphanAttachments.add(attachment);
                }
            } else if (block instanceof Ast.ThematicBreak) {
                attachmentOpen = false;
                delimiterPending = true;
            }
        }

        tagState.settle(Ast.TagTarget.NOTHING, null);
        // A tag comment above the first heading tags the whole oath, including the candidates
        // already seen above it.
        List<Ast.Example> tagged = examples;
        if (!oathTags.isEmpty()) {
            tagged = new ArrayList<>(examples.size());
            for (Ast.Example ex : examples) {
                tagged.add(new Ast.Example(
                        ex.scopeStack(), ex.span(), ex.body(), ex.precededByDelimiter(), union(ex.tags(), oathTags)));
            }
        }
        return new Ast.Doc(path, source, tagged, orphanAttachments, headings, tagState.tagComments);
    }

    private static List<String> scopeTexts(List<ScopeEntry> scopeStack) {
        List<String> texts = new ArrayList<>(scopeStack.size());
        for (ScopeEntry entry : scopeStack) {
            texts.add(entry.text());
        }
        return texts;
    }

    /** Exhaustive span accessor over the sealed {@link Ast.Block} union (no common interface method). */
    private static Span spanOf(Ast.Block block) {
        return switch (block) {
            case Ast.Heading h -> h.span();
            case Ast.Paragraph p -> p.span();
            case Ast.ListItem l -> l.span();
            case Ast.Blockquote b -> b.span();
            case Ast.Table t -> t.span();
            case Ast.Fence f -> f.span();
            case Ast.Image i -> i.span();
            case Ast.ThematicBreak t -> t.span();
            case Ast.Comment c -> c.span();
        };
    }
}
