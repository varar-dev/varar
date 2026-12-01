package dev.varar.core;

import io.cucumber.cucumberexpressions.CucumberExpression;
import io.cucumber.cucumberexpressions.CucumberExpressionParser;
import io.cucumber.cucumberexpressions.Expression;
import io.cucumber.cucumberexpressions.Node;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Which steps can possibly match a sentence, answered from the words in it — port of {@code
 * typescript/packages/core/src/step-index.ts}. Without this every step's pattern runs against every
 * sentence, and matching a project costs sentences × steps; with it, a sentence only pays for the
 * steps that share a word with it (varar-dev/varar#130).
 *
 * <p>It is an optimisation and nothing else: the candidates it returns are a superset of the steps
 * that match, in registration order, so the matcher finds exactly the hits it would find by trying
 * them all.
 */
public final class StepIndex {

    /**
     * What the matcher needs from a step expression, derived once when the step is registered
     * rather than once per sentence it is tried against.
     *
     * @param pattern the expression's regexp without its {@code ^…$} anchors, so it finds the
     *     expression anywhere in a sentence
     * @param keywords words every sentence matching this expression must contain as whole words —
     *     see {@link #keywordsOf}. Empty when the expression guarantees none.
     */
    public record StepScan(Pattern pattern, List<String> keywords) {
        public StepScan {
            keywords = List.copyOf(keywords);
        }
    }

    /** A run of letters, digits and underscores — what counts as a word of a sentence. */
    static final Pattern WORD = Pattern.compile("[\\p{L}\\p{N}_]+");

    // Step positions (indexes into the registry's steps), each filed under the one keyword of its
    // expression that fewest other steps share.
    private final Map<String, int[]> byKeyword;
    // Steps whose expression guarantees no word — always candidates.
    private final int[] unindexed;

    private StepIndex(Map<String, int[]> byKeyword, int[] unindexed) {
        this.byKeyword = byKeyword;
        this.unindexed = unindexed;
    }

    /** Derives a step's {@link StepScan} from its compiled expression. */
    public static StepScan stepScan(Expression compiled) {
        // cucumber-expressions anchors its regexp (`^…$`); strip the anchors to scan for the
        // expression inside a longer sentence.
        Pattern anchored = compiled.getRegexp();
        String source = anchored.pattern();
        if (source.startsWith("^")) source = source.substring(1);
        if (source.endsWith("$")) source = source.substring(0, source.length() - 1);
        return new StepScan(Pattern.compile(source, anchored.flags()), keywordsOf(compiled));
    }

    /**
     * The words of an expression's literal text that any matching sentence must contain <em>as
     * whole words</em>, so that looking a sentence's own words up finds the expression.
     *
     * <p>Only top-level text counts: an optional {@code (s)} may be absent, an alternation {@code
     * a/b} is one of several. And only a word with literal text on both sides of it: the neighbours
     * are then part of every match, so the word is delimited in the sentence exactly as it is in the
     * expression. A word at either end of a literal run touches a parameter, a group, or the edge of
     * the match, and can be glued to more word characters there — {@code {int}kg} matches inside
     * {@code 5kg}, and {@code log in} matches inside {@code blog in}. Such an expression is still
     * found, through another of its words or by being tried against every sentence.
     *
     * <p>A regular expression (not a cucumber expression) guarantees no word.
     */
    public static List<String> keywordsOf(Expression compiled) {
        if (!(compiled instanceof CucumberExpression)) return List.of();
        Node ast = new CucumberExpressionParser().parse(compiled.getSource());
        Set<String> keywords = new LinkedHashSet<>();
        StringBuilder run = new StringBuilder();
        List<Node> nodes = ast.nodes() == null ? List.of() : ast.nodes();
        for (Node node : nodes) {
            // A text node's token is the literal as it must appear in a sentence (escapes
            // resolved) — the same string the expression's regexp is built from.
            if (node.type() == Node.Type.TEXT_NODE) {
                run.append(node.token());
            } else {
                flush(run, keywords);
            }
        }
        flush(run, keywords);
        return List.copyOf(keywords);
    }

    private static void flush(StringBuilder run, Set<String> keywords) {
        java.util.regex.Matcher m = WORD.matcher(run);
        while (m.find()) {
            if (m.start() == 0 || m.end() == run.length()) continue;
            // A lone surrogate next to the word could pair up with whatever a parameter matches
            // beside it and become part of the word.
            if (Character.isSurrogate(run.charAt(m.start() - 1)) || Character.isSurrogate(run.charAt(m.end()))) {
                continue;
            }
            keywords.add(m.group());
        }
        run.setLength(0);
    }

    /** Indexes {@code steps} by keyword. Build it once per registry, not once per sentence. */
    public static StepIndex create(List<Registry.StepRegistration> steps) {
        Map<String, Integer> frequency = new HashMap<>();
        for (Registry.StepRegistration step : steps) {
            for (String keyword : step.scan().keywords()) frequency.merge(keyword, 1, Integer::sum);
        }
        Map<String, List<Integer>> filed = new HashMap<>();
        List<Integer> unindexed = new ArrayList<>();
        for (int position = 0; position < steps.size(); position++) {
            // File the step under its rarest keyword (the first of them on a tie), so a common word
            // like `the` does not make it a candidate for every sentence.
            String rarest = null;
            for (String keyword : steps.get(position).scan().keywords()) {
                if (rarest == null || frequency.get(keyword) < frequency.get(rarest)) rarest = keyword;
            }
            if (rarest == null) unindexed.add(position);
            else filed.computeIfAbsent(rarest, k -> new ArrayList<>()).add(position);
        }
        Map<String, int[]> byKeyword = new HashMap<>();
        filed.forEach((keyword, positions) -> byKeyword.put(keyword, toArray(positions)));
        return new StepIndex(Map.copyOf(byKeyword), toArray(unindexed));
    }

    /**
     * Positions of the steps worth trying against {@code sentence}, in registration order — the
     * order the matcher reports hits in, which decides how ties read in an ambiguity diagnostic.
     */
    public int[] candidates(List<Registry.StepRegistration> steps, String sentence) {
        Set<String> words = new HashSet<>();
        java.util.regex.Matcher m = WORD.matcher(sentence);
        while (m.find()) words.add(m.group());
        int[] found = Arrays.copyOf(unindexed, unindexed.length + 8);
        int count = unindexed.length;
        for (String word : words) {
            int[] filed = byKeyword.get(word);
            if (filed == null) continue;
            for (int position : filed) {
                // Filed under one keyword, but a match needs all of them.
                if (!words.containsAll(steps.get(position).scan().keywords())) continue;
                if (count == found.length) found = Arrays.copyOf(found, count * 2);
                found[count++] = position;
            }
        }
        int[] result = Arrays.copyOf(found, count);
        Arrays.sort(result);
        return result;
    }

    private static int[] toArray(List<Integer> list) {
        int[] out = new int[list.size()];
        for (int i = 0; i < out.length; i++) out[i] = list.get(i);
        return out;
    }
}
