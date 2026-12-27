package dev.varar.core;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Collectors;

/**
 * Diagnostics — port of the subset of {@code typescript/packages/core/src/diagnostics.ts} that {@link Plan}
 * actually needs.
 *
 * <p>Each diagnostic carries the same human-readable {@code message} as {@code diagnostics.ts}:
 * the conformance projection ({@code toPlanArtifact}) reads only {@code code}/{@code severity}/
 * {@code span}, but a test-framework adapter fails the run with the message (ADR 0016), so the
 * wording is the same in every port.
 *
 * <p>{@link Severity} mirrors {@code diagnostics.ts}'s {@code Severity} plus an {@code INFO} level
 * that TS doesn't currently define — included per this port's task brief so the enum doesn't need
 * a source-incompatible change the first time an {@code info}-level diagnostic is added.
 */
public final class Diagnostics {

    private Diagnostics() {}

    /** Diagnostic severity. TS only ever constructs {@code ERROR} today; {@code INFO} is unused. */
    public enum Severity {
        ERROR,
        WARNING,
        INFO
    }

    /**
     * The closed set of diagnostic codes {@code plan.ts} actually produces (mirrors TS's {@code
     * DiagnosticCode} string-literal union: {@code 'ambiguous-match' | 'error-fence-without-step'}).
     */
    public enum DiagnosticCode {
        AMBIGUOUS_MATCH,
        ERROR_FENCE_WITHOUT_STEP,
        DRIFT,
        /**
         * Reference blocks (ADR 0016): a link that resolves to no oath, to a section with no steps,
         * or to a chain that reaches itself.
         */
        REFERENCE_NOT_FOUND,
        REFERENCE_EMPTY,
        REFERENCE_CYCLE,
        /** The anchor a reference names belongs to more than one heading in the target document. */
        AMBIGUOUS_ANCHOR,
        /** A tag comment (ADR 0020) that tags nothing. */
        TAG_ATTACHES_TO_NOTHING,
        /** A tag comment above a paragraph that merges into the example before it (ADR 0020). */
        TAG_MERGES_INTO_EXAMPLE,
        /** An oath that plans no example (#220). */
        OATH_WITHOUT_EXAMPLES,
        /** An example in which every step is a stimulus (#220). */
        EXAMPLE_WITHOUT_SENSOR
    }

    /**
     * How loudly a configurable diagnostic is reported: not at all, as a warning (authoring tools
     * show it, a run ignores it), or as an error (a run fails on it, as on any plan error).
     */
    public enum DiagnosticLevel {
        OFF,
        WARN,
        ERROR;

        /** The level as varar.config.json spells it: {@code off}, {@code warn} or {@code error}. */
        public String wire() {
            return name().toLowerCase(Locale.ROOT);
        }

        /** The level varar.config.json spells {@code wire}, or {@code null} when it is none of the three. */
        public static DiagnosticLevel fromWire(Object wire) {
            for (DiagnosticLevel level : values()) {
                if (level.wire().equals(wire)) return level;
            }
            return null;
        }
    }

    /** The code of {@link #exampleWithoutSensor}, as varar.config.json's {@code diagnostics} names it. */
    public static final String EXAMPLE_WITHOUT_SENSOR = "example-without-sensor";

    /**
     * The codes varar.config.json's {@code diagnostics} may name, and the level each has when left
     * out. The levels a caller passes to {@link Plan#plan} are a sparse map of the same shape.
     */
    public static final Map<String, DiagnosticLevel> DEFAULT_DIAGNOSTIC_LEVELS =
            Map.of(EXAMPLE_WITHOUT_SENSOR, DiagnosticLevel.WARN);

    /**
     * One diagnostic: its code, severity, the source span it points at, and the human-readable
     * message a runner reports (worded as in {@code diagnostics.ts}, so every port says the same).
     */
    public record Diagnostic(DiagnosticCode code, Severity severity, Span span, String message) {}

    /** One step definition an ambiguous sentence matched — where it was registered. */
    public record Candidate(String expression, String sourceFile, int sourceLine) {}

    /** Mirrors {@code ambiguousMatch} in diagnostics.ts. {@code span} points at the ambiguous match region. */
    public static Diagnostic ambiguousMatch(String text, Span span, List<Candidate> candidates) {
        String lines = candidates.stream()
                .map(c -> "  '" + c.expression() + "'    at " + c.sourceFile() + ":" + c.sourceLine())
                .collect(Collectors.joining("\n"));
        return new Diagnostic(
                DiagnosticCode.AMBIGUOUS_MATCH,
                Severity.ERROR,
                span,
                "Ambiguous step: \"" + text + "\"\nMatched by:\n" + lines);
    }

    /** Mirrors {@code errorFenceWithoutStep} in diagnostics.ts. {@code span} points at the orphaned {@code ```error} fence. */
    public static Diagnostic errorFenceWithoutStep(Span span) {
        return new Diagnostic(
                DiagnosticCode.ERROR_FENCE_WITHOUT_STEP,
                Severity.ERROR,
                span,
                "This `error` fence marks the example as expected-to-fail, but the example has no step to run.");
    }

    /**
     * A reference block (ADR 0016) points at an oath the workspace does not hold. Never prose: a
     * link-only block that resolves to nothing has no other reading, so it fails the run rather
     * than degrading silently.
     */
    public static Diagnostic referenceNotFound(String text, String path, Span span) {
        return new Diagnostic(
                DiagnosticCode.REFERENCE_NOT_FOUND,
                Severity.ERROR,
                span,
                "Reference to \"" + text + "\" points at \"" + path + "\", which is not an oath in this "
                        + "workspace.\nCheck the path, and that the file is matched by the `docs` globs in "
                        + "varar.config.json.");
    }

    /**
     * The referenced document exists but the section contributes no steps — a mistyped anchor, or a
     * section that is pure prose.
     */
    public static Diagnostic referenceEmpty(String text, String path, String slug, Span span) {
        String where = slug.isEmpty() ? path : path + "#" + slug;
        return new Diagnostic(
                DiagnosticCode.REFERENCE_EMPTY,
                Severity.ERROR,
                span,
                "Reference to \"" + text + "\" resolves to \"" + where + "\", which contributes no steps.\n"
                        + "Check the heading the anchor names, and that its section contains a matching paragraph.");
    }

    /**
     * References nest to any depth, so a chain that reaches a section already on it is reported
     * rather than recursed into. {@code chain} ends with the repeated section.
     */
    public static Diagnostic referenceCycle(List<String> chain, Span span) {
        return new Diagnostic(
                DiagnosticCode.REFERENCE_CYCLE,
                Severity.ERROR,
                span,
                "Reference cycle: " + String.join(" \u2192 ", chain) + ".");
    }

    /**
     * The referenced document has two or more headings whose GFM slug is the anchor the link
     * names (GitHub would suffix the later ones {@code -1}, {@code -2}; Varar does not guess).
     * Reported instead of resolving either section, and instead of {@code reference-empty}.
     */
    public static Diagnostic ambiguousAnchor(
            String text, String path, String slug, List<Integer> headingLines, Span span) {
        return new Diagnostic(
                DiagnosticCode.AMBIGUOUS_ANCHOR,
                Severity.ERROR,
                span,
                "Reference to \"" + text + "\" is ambiguous: \"" + path + "\" has " + headingLines.size()
                        + " headings with the anchor \"#" + slug + "\" (lines "
                        + headingLines.stream().map(String::valueOf).collect(Collectors.joining(", "))
                        + ").\nRename the headings so each has an anchor of its own.");
    }

    /**
     * An oath that plans no example (#220). A file the {@code docs} globs match is declared an
     * oath, so one in which nothing runs is a mistake: an oath written ahead of its steps, or a
     * document that is not an oath at all. Not reported when a reference runs the oath's paragraphs
     * elsewhere, or when another error already explains why nothing was planned.
     */
    public static Diagnostic oathWithoutExamples(Span span) {
        return new Diagnostic(
                DiagnosticCode.OATH_WITHOUT_EXAMPLES,
                Severity.ERROR,
                span,
                "This oath has no example: no sentence in it matches a step. Write the steps, or leave the file out "
                        + "of the `docs` globs in varar.config.json.");
    }

    /**
     * An example in which every step is a stimulus (#220). It checks nothing but that its steps
     * don't throw; usually the sentence that states the outcome matches no step, so it is prose and
     * the example passes while asserting less than it says. A warning or an error, as
     * varar.config.json's {@code diagnostics} says (a warning when it says nothing).
     */
    public static Diagnostic exampleWithoutSensor(Span span, Severity severity) {
        return new Diagnostic(
                DiagnosticCode.EXAMPLE_WITHOUT_SENSOR,
                severity,
                span,
                "This example has no sensor, so it checks nothing but that its steps don't throw. Write a sensor for "
                        + "the outcome it describes.");
    }

    /**
     * A tag comment (ADR 0020) whose next block is not a heading or a paragraph that belongs to an
     * example: it tags nothing. An error, because a selection by tag would quietly shrink by the
     * examples its author meant to tag.
     */
    public static Diagnostic tagAttachesToNothing(Span span) {
        return new Diagnostic(
                DiagnosticCode.TAG_ATTACHES_TO_NOTHING,
                Severity.ERROR,
                span,
                "This tag comment tags nothing: put it directly above a heading, or above a paragraph that is an "
                        + "example.");
    }

    /**
     * A tag comment above a paragraph that joins the example already open — a comment is not a
     * delimiter, so the two paragraphs are one example. The tags still apply to that whole example;
     * the author most likely forgot a {@code ---}.
     */
    public static Diagnostic tagMergesIntoExample(Span span) {
        return new Diagnostic(
                DiagnosticCode.TAG_MERGES_INTO_EXAMPLE,
                Severity.WARNING,
                span,
                "This tag comment is above a paragraph that continues the example before it, so it tags that whole "
                        + "example. Add a `---` or a heading above the comment to start a new example.");
    }

    /**
     * A tag comment above a heading whose section, subsections included, holds no example. It tags
     * nothing just as one above prose does, and gets the same code: the section was declared to
     * hold examples and none of its paragraphs runs (#220).
     */
    public static Diagnostic tagCoversNoExample(Span span) {
        return new Diagnostic(
                DiagnosticCode.TAG_ATTACHES_TO_NOTHING,
                Severity.ERROR,
                span,
                "This tag comment tags nothing: there is no example in what it covers.");
    }
}
