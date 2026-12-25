package dev.varar.core;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Splits a block of text into sentence-level spans, so the matcher can try each sentence in a
 * paragraph independently against step definitions.
 *
 * <p>Port of {@code typescript/packages/core/src/sentences.ts}. Java's {@code String}/{@code char} are already
 * UTF-16 code-unit indexed (see {@link Span}'s javadoc), so — as with the other core modules —
 * this iterates and slices directly on {@code String} offsets, exactly as {@code sentences.ts}
 * does, with no code-point conversion layer.
 */
public final class Sentences {

    private Sentences() {}

    /**
     * One sentence of a block's text, as the matcher sees it.
     *
     * <p>A soft line break (a plain newline inside a paragraph, which Markdown renders as a space)
     * is not a boundary: the line break and the spaces around it read as one space in {@code
     * text}, so a step expression can span a wrapped line. Only a hard line break ends a sentence
     * (see {@link #splitSentences}). Because collapsing a line break changes the text's length,
     * {@code offsets} maps a position in {@code text} back to the block text: use {@link
     * #blockOffset}.
     *
     * @param startOffset where the sentence starts in the block text
     * @param endOffset where the sentence ends in the block text
     * @param offsets where each stretch of {@code text} starts in the block text, in order. The
     *     first entry is always {@code (0, startOffset)}; every soft line break adds one after the
     *     space it became.
     */
    public record Sentence(String text, int startOffset, int endOffset, List<SentenceOffset> offsets) {
        public Sentence {
            offsets = List.copyOf(offsets);
        }
    }

    /** A position in a sentence's text and the block-text position it stands for. */
    public record SentenceOffset(int textOffset, int blockOffset) {}

    /** A soft line break and the spaces or tabs around it: one space in a sentence. */
    private static final Pattern SOFT_BREAK = Pattern.compile("[ \\t]*\\n[ \\t]*");

    private static final Set<String> ABBREVIATIONS = Set.of("e.g.", "i.e.", "etc.", "cf.", "vs.");

    /**
     * Splits {@code text} on {@code .}/{@code !}/{@code ?} terminators and on hard line breaks (a
     * line ending in a backslash or in two or more spaces, or followed by a blank line); any other
     * newline is a soft line break and stays inside the sentence. Skips backtick
     * code-span and double-quoted-string interiors, and treating decimal numbers and a fixed
     * abbreviation list ({@code e.g.}, {@code i.e.}, {@code etc.}, {@code cf.}, {@code vs.}) as
     * non-terminating dots.
     */
    public static List<Sentence> splitSentences(String text) {
        List<Sentence> out = new ArrayList<>();
        int segmentStart = 0;
        boolean[] skip = new boolean[text.length()];

        // Mark backtick code spans and double-quoted strings as no-split zones.
        // This keeps terminators like `!` and `?` inside `"Hello, world!"` from
        // breaking up a sentence the matcher needs as a whole `{string}` token.
        for (int j = 0; j < text.length(); j++) {
            char c = text.charAt(j);
            if (c == '`') {
                int close = text.indexOf('`', j + 1);
                if (close == -1) break;
                for (int k = j; k <= close; k++) skip[k] = true;
                j = close;
            } else if (c == '"') {
                int close = text.indexOf('"', j + 1);
                if (close == -1) break;
                for (int k = j; k <= close; k++) skip[k] = true;
                j = close;
            }
        }

        int i = 0;
        while (i < text.length()) {
            if (skip[i]) {
                i++;
                continue;
            }
            char ch = text.charAt(i);
            boolean terminator = ch == '.' || ch == '!' || ch == '?';
            if ((terminator && !(ch == '.' && isInsideNumberOrAbbrev(text, i))) || isHardBreak(text, i)) {
                // A terminator belongs to its sentence; a hard break's backslash is markup.
                int end = terminator ? i + 1 : (i > 0 && text.charAt(i - 1) == '\\') ? i - 1 : i;
                pushSegment(out, text, segmentStart, end);
                i = terminator ? i + 1 : i;
                // Skip any following whitespace (spaces, tabs, newlines) so the next sentence
                // starts at its first content character.
                while (i < text.length() && isSpace(text.charAt(i))) i++;
                segmentStart = i;
                continue;
            }
            i++;
        }
        pushSegment(out, text, segmentStart, text.length());
        return List.copyOf(out);
    }

    /** Where {@code textOffset} (a position in {@code sentence.text()}) is in the block text. */
    public static int blockOffset(Sentence sentence, int textOffset) {
        SentenceOffset at = sentence.offsets().isEmpty()
                ? new SentenceOffset(0, sentence.startOffset())
                : sentence.offsets().get(0);
        for (SentenceOffset o : sentence.offsets()) {
            if (o.textOffset() > textOffset) break;
            at = o;
        }
        return at.blockOffset() + (textOffset - at.textOffset());
    }

    /**
     * The text of a block-text range as a sentence reads it: soft line breaks, and the spaces
     * around them, as one space.
     */
    public static String collapseSoftBreaks(String text) {
        return SOFT_BREAK.matcher(text).replaceAll(" ");
    }

    /**
     * A newline that ends a sentence: after a backslash, after two or more spaces, or before a
     * blank line (or the end of the text).
     */
    private static boolean isHardBreak(String text, int i) {
        if (text.charAt(i) != '\n') return false;
        if (i >= 1 && text.charAt(i - 1) == '\\') return true;
        if (i >= 2 && text.charAt(i - 1) == ' ' && text.charAt(i - 2) == ' ') return true;
        int j = i + 1;
        while (j < text.length() && (text.charAt(j) == ' ' || text.charAt(j) == '\t')) j++;
        return j >= text.length() || text.charAt(j) == '\n';
    }

    private static boolean isSpace(char c) {
        return c == ' ' || c == '\t' || c == '\n';
    }

    private static void pushSegment(List<Sentence> out, String text, int start, int end) {
        if (end <= start) return;
        String raw = text.substring(start, end);
        String trimmed = raw.strip();
        if (trimmed.isEmpty()) return;
        int startOffset = start + (raw.length() - raw.stripLeading().length());
        List<SentenceOffset> offsets = new ArrayList<>();
        offsets.add(new SentenceOffset(0, startOffset));
        StringBuilder sentence = new StringBuilder();
        int last = 0;
        Matcher m = SOFT_BREAK.matcher(trimmed);
        while (m.find()) {
            sentence.append(trimmed, last, m.start()).append(' ');
            last = m.end();
            offsets.add(new SentenceOffset(sentence.length(), startOffset + last));
        }
        sentence.append(trimmed, last, trimmed.length());
        out.add(new Sentence(sentence.toString(), startOffset, startOffset + trimmed.length(), offsets));
    }

    private static boolean isInsideNumberOrAbbrev(String text, int dotPos) {
        char prev = dotPos - 1 >= 0 ? text.charAt(dotPos - 1) : '\0';
        char next = dotPos + 1 < text.length() ? text.charAt(dotPos + 1) : '\0';
        if (prev >= '0' && prev <= '9' && next >= '0' && next <= '9') return true;
        // Check known abbreviations ending at dotPos+1
        for (String abbrev : ABBREVIATIONS) {
            int from = Math.max(0, dotPos + 1 - abbrev.length());
            if (text.substring(from, dotPos + 1).equals(abbrev)) return true;
        }
        // Lowercase letter following → likely intra-word
        if (next >= 'a' && next <= 'z') return true;
        return false;
    }
}
