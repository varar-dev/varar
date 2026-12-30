package dev.varar.core;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Pattern;

/**
 * The planner — port of {@code typescript/packages/core/src/plan.ts}. For each {@link Ast.Example} in a {@link
 * Ast.Doc}, plans every text-bearing block via {@link Matcher}, lifts block-relative match
 * offsets to absolute source {@link Span}s, attaches trailing {@link Ast.Table}/{@link Ast.Fence}
 * nodes to the last step (data table / doc string), handles the {@code ```error} fence
 * convention, detects header-bound tables (expanding them into one example per row), and collects
 * {@code ambiguous-match}/{@code error-fence-without-step} diagnostics.
 *
 * <p>Java's {@code String}/{@code char} are already UTF-16 code-unit indexed (see {@link Span}'s
 * javadoc), so — like {@link Matcher} and unlike the Python port — this needs no code-point/UTF-16
 * conversion layer: every offset here is a plain {@code String} index throughout.
 */
public final class Plan {

    private Plan() {}

    // -----------------------------------------------------------------------------------------
    // Public types
    // -----------------------------------------------------------------------------------------

    /**
     * The result of planning a whole {@link Ast.Doc}.
     *
     * @param consumed the spans of the candidate paragraphs left out because a reference block
     *     consumes the section they sit in (ADR 0016) — from this document or another. They run
     *     where they are referenced, not here, so drift treats them as neither live nor drifted
     *     (#117).
     */
    public record ExecutionPlan(
            Ast.Doc doc, List<PlannedExample> examples, List<Diagnostics.Diagnostic> diagnostics, List<Span> consumed) {
        public ExecutionPlan {
            examples = List.copyOf(examples);
            diagnostics = List.copyOf(diagnostics);
            consumed = List.copyOf(consumed);
        }
    }

    /**
     * One matched-and-runnable example.
     *
     * <p>{@code headerBinding}/{@code expectedOutcome}/{@code expectedErrorMessage} are {@code
     * null} when not applicable (TS's optional fields). {@code rowChecks} is {@code null} except
     * on a header-bound table's row examples.
     *
     * <p>{@code rowChecks} stays typed {@code List<?>} rather than {@code List<CellDiff.RowCheck>}
     * — matching this record's original interface spec — even though each element is now the
     * canonical {@link CellDiff.RowCheck} from {@code CellDiff.java} (this field predates that
     * type; see {@code CellDiff.java}'s javadoc for the {@code column}/{@code value}/{@code span}
     * shape).
     *
     * <p>{@code name} is what a report shows (ADR 0017): the innermost heading, {@code heading ›
     * first sentence} when several examples share it, numbered when still equal — presentation
     * only, never an identity. {@code key} is the example's identity: its first paragraph's
     * normalised text ({@link #deriveExampleKey}), stable under heading edits and renumbering.
     *
     * <p>{@code tags} are the example's tags (ADR 0020): those of the paragraphs it is made of, of
     * the sections enclosing it and of the oath — sorted, de-duplicated. Not part of its name or
     * key: adding or removing a tag is never drift.
     */
    public record PlannedExample(
            String name,
            String key,
            List<String> scopeStack,
            Span span,
            List<PlannedStep> steps,
            List<String> tags,
            HeaderBinding headerBinding,
            List<?> rowChecks,
            String expectedOutcome,
            String expectedErrorMessage) {
        public PlannedExample {
            scopeStack = List.copyOf(scopeStack);
            steps = List.copyOf(steps);
            tags = List.copyOf(tags);
            if (rowChecks != null) rowChecks = List.copyOf(rowChecks);
        }
    }

    /**
     * Describes the binding paragraph shared by every row of a header-bound table: the matched
     * step's span in that paragraph, plus one span per header cell located where it appears there.
     */
    public record HeaderBinding(Span matchSpan, List<Span> paramSpans, Registry.StepRegistration stepDef) {
        public HeaderBinding {
            paramSpans = List.copyOf(paramSpans);
        }
    }

    /**
     * One matched step: its text, source span, captured-parameter spans, args, and attachments.
     * {@code formats} is copied from the {@link Matcher.Hit} — each captured argument's
     * parameter-type display formatter, aligned 1:1 with {@code args} ({@code null} entries
     * when the type has none) — so the executor can render parameter mismatches without
     * reaching back into the registry. Copied null-tolerantly ({@code List.copyOf} rejects
     * nulls).
     */
    /**
     * @param paramTexts the notation each parameter matched, sliced at plan time from the document
     *     the step was WRITTEN in. Consumers must use this rather than slicing the running oath's
     *     source: a step a reference block spliced in (ADR 0016) has spans in a different document.
     * @param docPath set only on such a spliced step — the document its spans belong to; {@code
     *     null} means the example's own document.
     */
    public record PlannedStep(
            String text,
            Span matchSpan,
            List<Span> paramSpans,
            Registry.StepRegistration stepDef,
            List<Object> args,
            List<Function<Object, String>> formats,
            Ast.Table dataTable,
            Ast.Fence docString,
            List<String> paramTexts,
            String docPath,
            PlannedImage image) {
        public PlannedStep {
            paramSpans = List.copyOf(paramSpans);
            args = List.copyOf(args);
            formats = Collections.unmodifiableList(new ArrayList<>(formats));
            paramTexts = List.copyOf(paramTexts);
        }

        /** Same step, tagged with the document its spans belong to. */
        public PlannedStep withDocPath(String path) {
            return new PlannedStep(
                    text, matchSpan, paramSpans, stepDef, args, formats, dataTable, docString, paramTexts, path, image);
        }

        /** A step with no image block after it. */
        public PlannedStep(
                String text,
                Span matchSpan,
                List<Span> paramSpans,
                Registry.StepRegistration stepDef,
                List<Object> args,
                List<Function<Object, String>> formats,
                Ast.Table dataTable,
                Ast.Fence docString,
                List<String> paramTexts,
                String docPath) {
            this(text, matchSpan, paramSpans, stepDef, args, formats, dataTable, docString, paramTexts, docPath, null);
        }
    }

    /**
     * The image block after a step (ADR 0023): the last argument of the handler, and for a sensor
     * its last comparison slot. {@code path} is the file from the workspace root — the target
     * resolved against the oath; the root is the directory varar.config.json is in, and a path
     * that starts with {@code ../} climbs out of it. {@code path} is null when the target is not a
     * relative file, {@code mediaType} null when the extension does not say; either fails the step
     * when it runs. {@code span} is the target as written: where a mismatch is anchored. {@code
     * comparator} is the project's comparator for {@code mediaType}, resolved here like a step's
     * definition is; null when the project registered none for it.
     */
    public record PlannedImage(
            String target,
            String path,
            String mediaType,
            String alt,
            String title,
            Span span,
            Comparators.Registration comparator) {}

    // -----------------------------------------------------------------------------------------
    // Main entry point
    // -----------------------------------------------------------------------------------------

    /**
     * Plans {@code doc} against {@code registry}: mirrors {@code plan()} in plan.ts exactly. Every
     * configurable diagnostic has its default level.
     */
    public static ExecutionPlan plan(Ast.Doc doc, Registry registry, Reference.OathWorkspace workspace) {
        return plan(doc, registry, workspace, Map.of());
    }

    /**
     * As {@link #plan(Ast.Doc, Registry, Reference.OathWorkspace)}, with the level of each
     * configurable diagnostic: varar.config.json's {@code diagnostics}. A code left out of {@code
     * levels} has its default level ({@link Diagnostics#DEFAULT_DIAGNOSTIC_LEVELS}).
     */
    public static ExecutionPlan plan(
            Ast.Doc doc,
            Registry registry,
            Reference.OathWorkspace workspace,
            Map<String, Diagnostics.DiagnosticLevel> levels) {
        List<Diagnostics.Diagnostic> diagnostics = new ArrayList<>();
        PlanContext ctx = new PlanContext(registry);

        // Phase 1: plan each candidate paragraph independently into a "unit". A section another
        // oath references stops being a standalone example: it runs where it is referenced, not
        // here (ADR 0016).
        List<CandidateUnit> units = new ArrayList<>(doc.examples().size());
        // Each unit's candidate index in doc.examples(), parallel to units.
        List<Integer> unitIndex = new ArrayList<>(doc.examples().size());
        List<Span> consumedSpans = new ArrayList<>();
        for (int index = 0; index < doc.examples().size(); index++) {
            Ast.Example ex = doc.examples().get(index);
            if (consumed(ex, doc, workspace)) {
                consumedSpans.add(ex.span());
                continue;
            }
            units.add(planCandidate(ex, doc, ctx, diagnostics));
            unitIndex.add(index);
        }

        // ADR 0020: the candidates a tag comment sits directly above, and that comment's span, to
        // report a tag that ends up tagging nothing or merging into the example before it.
        Map<Integer, Span> taggedBy = new HashMap<>();
        for (Ast.TagComment c : doc.tagComments()) {
            if (c.target() == Ast.TagTarget.NOTHING) diagnostics.add(Diagnostics.tagAttachesToNothing(c.span()));
            if (c.target() == Ast.TagTarget.EXAMPLE && c.example() != null) taggedBy.put(c.example(), c.span());
        }

        // Phase 2: group adjacent candidates into examples. A matching candidate starts a new
        // example, unless the candidate before it leaves the example open (ADR 0022): one that ends
        // with a table or doc string, a reference block, or a list item when this one is a list
        // item too. A reference block itself always joins the open example. A heading or `---`
        // between two candidates always starts a new one. A non-matching candidate (prose) is a
        // delimiter: it closes the open example and is dropped. A header-bound table candidate is
        // standalone — it already emits one example per row.
        List<PlannedExample> examples = new ArrayList<>();
        MergedExample open = null;
        // What the last candidate of the open example lets join it.
        Carry carry = Carry.NONE;
        for (int u = 0; u < units.size(); u++) {
            CandidateUnit unit = units.get(u);
            Span tagComment = taggedBy.get(unitIndex.get(u));
            if (unit instanceof HeaderBoundUnit hb) {
                if (open != null) {
                    examples.add(finishMerged(open, ctx.linesOf(doc)));
                    open = null;
                }
                carry = Carry.NONE;
                examples.addAll(hb.rows());
                continue;
            }
            if (unit instanceof ReferenceUnit ru) {
                // Splice the referenced section's steps in at this position. Only the reference
                // block itself is subject to the delimiter rule; everything it splices in belongs
                // to the same sequence, so a section of several paragraphs stays one example.
                List<StepsUnit> resolved = resolveReference(ru, doc, ctx, workspace, diagnostics, List.of());
                for (int i = 0; i < resolved.size(); i++) {
                    StepsUnit spliced = resolved.get(i);
                    MergedExample current;
                    if (open != null && (i > 0 || !ru.precededByDelimiter())) {
                        mergeInto(open, spliced, true);
                        if (i == 0) {
                            // The reference block's own tags join the open example.
                            open.tags = Structurer.union(open.tags, ru.tags());
                            if (tagComment != null) diagnostics.add(Diagnostics.tagMergesIntoExample(tagComment));
                        }
                        current = open;
                    } else {
                        if (open != null) examples.add(finishMerged(open, ctx.linesOf(doc)));
                        current = startMerged(spliced);
                        // An example that OPENS with a reference is keyed by its own first matching
                        // paragraph, not by the section it pulls in — and it sits under THIS
                        // document's headings, not the section's.
                        current.keyFromReference = true;
                        current.scopeStack = ru.scopeStack();
                        current.startOffset = ru.span().startOffset();
                        // A referenced section lends its steps, not its tags.
                        current.tags = ru.tags();
                        open = current;
                    }
                    // A spliced unit's span is in the referenced document; the example's span is in
                    // this one. It ends at the reference block until a later paragraph of the
                    // example's own extends it.
                    current.endOffset = ru.span().endOffset();
                }
                // An example goes on after a reference block, whatever it spliced in.
                if (open != null) carry = Carry.ANY;
                continue;
            }
            StepsUnit su = (StepsUnit) unit;
            if (!su.matched()) {
                // Prose paragraph — a delimiter. Drop it and end the open example. A tag comment
                // above it tags nothing.
                if (tagComment != null) diagnostics.add(Diagnostics.tagAttachesToNothing(tagComment));
                if (open != null) {
                    examples.add(finishMerged(open, ctx.linesOf(doc)));
                    open = null;
                }
                carry = Carry.NONE;
                continue;
            }
            boolean joins = open != null
                    && !su.precededByDelimiter()
                    && (carry == Carry.ANY || (carry == Carry.LIST && su.listItem()));
            if (joins) {
                mergeInto(open, su, false);
                if (tagComment != null) diagnostics.add(Diagnostics.tagMergesIntoExample(tagComment));
            } else {
                if (open != null) examples.add(finishMerged(open, ctx.linesOf(doc)));
                open = startMerged(su);
            }
            carry = su.attached() ? Carry.ANY : su.listItem() ? Carry.LIST : Carry.NONE;
        }
        if (open != null) examples.add(finishMerged(open, ctx.linesOf(doc)));

        // A tag comment above a heading tags a section; one that covers no example tags nothing
        // (#220). A section a reference consumes runs where it is referenced, so its candidates
        // still count as covered.
        List<Integer> starts = new ArrayList<>();
        for (PlannedExample ex : examples) starts.add(ex.span().startOffset());
        for (Span span : consumedSpans) starts.add(span.startOffset());
        for (Ast.TagComment c : doc.tagComments()) {
            if (c.target() != Ast.TagTarget.SECTION) continue;
            int[] range = sectionRange(doc, c.span().endOffset());
            boolean covered = starts.stream().anyMatch(offset -> range[0] <= offset && offset < range[1]);
            if (!covered) diagnostics.add(Diagnostics.tagCoversNoExample(c.span()));
        }

        // A table or fence that doesn't attach to a step is just Markdown content, not a mistake
        // — it produces no diagnostic.

        // An oath in which nothing runs (#220), unless a reference runs its paragraphs elsewhere
        // or an error above already says why.
        if (examples.isEmpty()
                && consumedSpans.isEmpty()
                && diagnostics.stream().noneMatch(d -> d.severity() == Diagnostics.Severity.ERROR)) {
            diagnostics.add(Diagnostics.oathWithoutExamples(anchorSpan(doc)));
        }

        diagnostics.addAll(examplesWithoutSensor(examples, diagnostics, levels));

        return new ExecutionPlan(doc, nameExamples(examples), diagnostics, consumedSpans);
    }

    /**
     * Every example in which each step is a stimulus (#220), at the configured level. Not reported
     * for an expected-to-fail example, whose failure is the outcome, or while the oath has an
     * error: an ambiguous sentence is not planned, and it may be the sensor. A step with no role
     * settles nothing, so an example holding one is left alone. The rows of a header-bound table
     * share one diagnostic, at their binding paragraph.
     */
    private static List<Diagnostics.Diagnostic> examplesWithoutSensor(
            List<PlannedExample> examples,
            List<Diagnostics.Diagnostic> diagnostics,
            Map<String, Diagnostics.DiagnosticLevel> levels) {
        Diagnostics.DiagnosticLevel level = levels.get(Diagnostics.EXAMPLE_WITHOUT_SENSOR);
        if (level == null) level = Diagnostics.DEFAULT_DIAGNOSTIC_LEVELS.get(Diagnostics.EXAMPLE_WITHOUT_SENSOR);
        if (level == Diagnostics.DiagnosticLevel.OFF
                || diagnostics.stream().anyMatch(d -> d.severity() == Diagnostics.Severity.ERROR)) {
            return List.of();
        }
        Diagnostics.Severity severity =
                level == Diagnostics.DiagnosticLevel.ERROR ? Diagnostics.Severity.ERROR : Diagnostics.Severity.WARNING;
        List<Diagnostics.Diagnostic> out = new ArrayList<>();
        Set<Integer> seen = new HashSet<>();
        for (PlannedExample ex : examples) {
            if ("fail".equals(ex.expectedOutcome())) continue;
            if (!ex.steps().stream().allMatch(step -> step.stepDef().kind() == StepKind.STIMULUS)) continue;
            Span span = ex.headerBinding() != null ? ex.headerBinding().matchSpan() : ex.span();
            if (!seen.add(span.startOffset())) continue;
            out.add(Diagnostics.exampleWithoutSensor(span, severity));
        }
        return out;
    }

    /**
     * The offsets a section spans: from the first heading at or after {@code offset} to the next
     * heading of the same or a higher level, or the end of the document.
     */
    private static int[] sectionRange(Ast.Doc doc, int offset) {
        List<Ast.Heading> headings = doc.headings();
        for (int i = 0; i < headings.size(); i++) {
            Ast.Heading heading = headings.get(i);
            if (heading.span().startOffset() < offset) continue;
            for (Ast.Heading later : headings.subList(i + 1, headings.size())) {
                if (later.level() <= heading.level()) {
                    return new int[] {heading.span().startOffset(), later.span().startOffset()};
                }
            }
            return new int[] {heading.span().startOffset(), Integer.MAX_VALUE};
        }
        return new int[] {offset, offset};
    }

    /**
     * Where a diagnostic about the whole oath points: its first heading, else its first paragraph,
     * else the start of the file.
     */
    private static Span anchorSpan(Ast.Doc doc) {
        if (!doc.headings().isEmpty()) return doc.headings().get(0).span();
        if (!doc.examples().isEmpty()) return doc.examples().get(0).span();
        return new Span(0, 0, 1, 1, 1, 1);
    }

    /**
     * ADR 0017 §1. Names every example of one oath, in document order. A header-bound row keeps
     * its cell name. Any other example is named by its innermost heading when it is the only
     * example under that heading chain, by {@code heading › first sentence} when it shares the
     * chain, and by its first sentence when no heading encloses it. Names still equal after that
     * get {@code " (2)"}, {@code " (3)"} … in document order.
     */
    private static List<PlannedExample> nameExamples(List<PlannedExample> examples) {
        Map<List<String>, Integer> sharing = new HashMap<>();
        for (PlannedExample ex : examples) {
            if (ex.headerBinding() == null) sharing.merge(ex.scopeStack(), 1, Integer::sum);
        }
        Map<String, Integer> seen = new HashMap<>();
        List<PlannedExample> named = new ArrayList<>(examples.size());
        for (PlannedExample ex : examples) {
            String base =
                    ex.headerBinding() != null ? ex.name() : baseName(ex, sharing.getOrDefault(ex.scopeStack(), 0));
            int n = seen.merge(base, 1, Integer::sum);
            named.add(new PlannedExample(
                    n == 1 ? base : base + " (" + n + ")",
                    ex.key(),
                    ex.scopeStack(),
                    ex.span(),
                    ex.steps(),
                    ex.tags(),
                    ex.headerBinding(),
                    ex.rowChecks(),
                    ex.expectedOutcome(),
                    ex.expectedErrorMessage()));
        }
        return List.copyOf(named);
    }

    private static String baseName(PlannedExample ex, int sharingChain) {
        List<String> scope = ex.scopeStack();
        if (scope.isEmpty()) return firstSentence(ex.key());
        String heading = scope.get(scope.size() - 1);
        return sharingChain > 1 ? heading + " \u203a " + firstSentence(ex.key()) : heading;
    }

    /** The first sentence of an example's key, split as steps are, without its terminator. */
    private static String firstSentence(String key) {
        List<Sentences.Sentence> sentences = Sentences.splitSentences(key);
        String first = sentences.isEmpty() ? key : sentences.get(0).text();
        return stripTerminator(first);
    }

    private static String stripTerminator(String text) {
        if (!text.isEmpty()) {
            char last = text.charAt(text.length() - 1);
            if (last == '.' || last == '!' || last == '?') return text.substring(0, text.length() - 1);
        }
        return text;
    }

    /**
     * What one {@link #plan} call derives once and every candidate then shares: the index that
     * narrows which steps a sentence is tried against, and a line index per document spans are
     * taken from — the planned one, plus any a reference block reaches into. Deriving either per
     * sentence or per span is what made planning cost sentences × steps and spans × document length
     * (varar-dev/varar#130). The line-index memo is the only state, local to one {@code plan} call;
     * it is keyed by identity because a {@link Ast.Doc}'s own {@code equals}/{@code hashCode} walk
     * its whole content.
     */
    private static final class PlanContext {
        private final Registry registry;
        private final StepIndex stepIndex;
        private final Map<Ast.Doc, Span.LineIndex> lines = new IdentityHashMap<>();

        PlanContext(Registry registry) {
            this.registry = registry;
            this.stepIndex = StepIndex.create(registry.steps());
        }

        Registry registry() {
            return registry;
        }

        StepIndex stepIndex() {
            return stepIndex;
        }

        Span.LineIndex linesOf(Ast.Doc doc) {
            return lines.computeIfAbsent(doc, d -> Span.lineIndex(d.source()));
        }
    }

    // -----------------------------------------------------------------------------------------
    // Internal: two-phase grouping (ADR 0012, ADR 0022)
    // -----------------------------------------------------------------------------------------

    /**
     * What may join the open example after its last candidate (ADR 0022): any matching candidate,
     * only a list item, or nothing.
     */
    private enum Carry {
        ANY,
        LIST,
        NONE
    }

    /** One candidate paragraph, planned in isolation. */
    private sealed interface CandidateUnit permits HeaderBoundUnit, StepsUnit, ReferenceUnit {}

    /**
     * A reference block: its whole text is a link to an oath section, whose steps are spliced in
     * here (ADR 0016). Never prose, so it does not close the open example. Carries the referring
     * document's own heading chain and the block's own span: an example this reference opens
     * belongs here, not to the section.
     */
    private record ReferenceUnit(
            Reference.Ref reference, boolean precededByDelimiter, List<String> scopeStack, Span span, List<String> tags)
            implements CandidateUnit {}

    /** A header-bound table candidate — standalone, one planned example per data row. */
    private record HeaderBoundUnit(List<PlannedExample> rows) implements CandidateUnit {}

    /**
     * A step-bearing candidate (or a non-matching prose paragraph, {@code matched == false}).
     *
     * @param listItem the candidate is a list item: the next item of the list joins it.
     * @param attached a table or doc string follows the candidate's text: the next matching
     *     candidate joins it.
     */
    private record StepsUnit(
            boolean matched,
            boolean precededByDelimiter,
            boolean listItem,
            boolean attached,
            String key,
            List<String> scopeStack,
            Span span,
            List<PlannedStep> steps,
            List<String> tags,
            String expectedOutcome,
            String expectedErrorMessage)
            implements CandidateUnit {}

    /**
     * A step-bearing candidate accumulating into one example while adjacent matching candidates
     * keep merging in. Mutable — the grouping loop appends steps and extends the end offset in
     * place; {@link #finishMerged} freezes it into an immutable {@link PlannedExample}.
     */
    private static final class MergedExample {
        String key;
        List<String> scopeStack;
        int startOffset;
        int endOffset;
        List<PlannedStep> steps;
        List<String> tags;
        String expectedOutcome; // null or "fail"
        String expectedErrorMessage; // null when absent

        /**
         * True while the key came from a spliced (referenced) paragraph and is waiting to be
         * replaced by the example's own first matching paragraph.
         */
        boolean keyFromReference;
    }

    private static MergedExample startMerged(StepsUnit unit) {
        MergedExample m = new MergedExample();
        m.key = unit.key();
        m.scopeStack = unit.scopeStack();
        m.startOffset = unit.span().startOffset();
        m.endOffset = unit.span().endOffset();
        m.steps = new ArrayList<>(unit.steps());
        m.tags = unit.tags();
        m.expectedOutcome = unit.expectedOutcome();
        m.expectedErrorMessage = unit.expectedErrorMessage();
        return m;
    }

    private static void mergeInto(MergedExample open, StepsUnit unit, boolean fromReference) {
        if (open.keyFromReference && !fromReference) {
            open.key = unit.key();
            open.scopeStack = unit.scopeStack();
            open.keyFromReference = false;
        }
        open.endOffset = unit.span().endOffset();
        open.steps.addAll(unit.steps());
        // A spliced paragraph's tags belong to the section it was written in.
        if (!fromReference) open.tags = Structurer.union(open.tags, unit.tags());
        // Any error fence in a merged part marks the whole example expected-to-fail; keep the first
        // message we see.
        if ("fail".equals(unit.expectedOutcome())) {
            open.expectedOutcome = "fail";
            if (open.expectedErrorMessage == null && unit.expectedErrorMessage() != null) {
                open.expectedErrorMessage = unit.expectedErrorMessage();
            }
        }
    }

    private static PlannedExample finishMerged(MergedExample open, Span.LineIndex lines) {
        Span span = Span.spanAt(lines, open.startOffset, open.endOffset);
        return new PlannedExample(
                open.key, // named once the whole oath is planned (nameExamples)
                open.key,
                open.scopeStack,
                span,
                open.steps,
                open.tags,
                null,
                null,
                open.expectedOutcome,
                open.expectedErrorMessage);
    }

    /**
     * Plans a single candidate paragraph (plus its attached tables/fences) in isolation. Emits
     * ambiguity / error-fence diagnostics into {@code diagnostics}. Uses the same per-candidate
     * logic the old single-pass planner ran per example; grouping is Phase 2's job.
     */
    private static boolean consumed(Ast.Example ex, Ast.Doc doc, Reference.OathWorkspace workspace) {
        if (workspace.referenced().contains(Reference.sectionKey(doc.path(), ""))) return true;
        for (String h : ex.scopeStack()) {
            if (workspace.referenced().contains(Reference.sectionKey(doc.path(), Reference.slugify(h)))) {
                return true;
            }
        }
        return false;
    }

    /**
     * Resolves one reference block into the step-bearing units of the section it names,
     * recursively: a referenced section may itself contain reference blocks, to any depth (ADR 0016
     * leaves depth to the author's judgement). {@code chain} carries the sections currently being
     * resolved so a repeat is reported as a cycle instead of recursing forever.
     */
    private static List<StepsUnit> resolveReference(
            ReferenceUnit unit,
            Ast.Doc from,
            PlanContext ctx,
            Reference.OathWorkspace workspace,
            List<Diagnostics.Diagnostic> diagnostics,
            List<String> chain) {
        Reference.Ref ref = unit.reference();
        String key = Reference.sectionKey(ref.path(), ref.slug());
        if (chain.contains(key)) {
            List<String> cycle = new ArrayList<>(chain);
            cycle.add(key);
            diagnostics.add(Diagnostics.referenceCycle(cycle, unit.span()));
            return List.of();
        }
        // A same-file reference resolves against the document being planned, which is not
        // necessarily in the workspace.
        Ast.Doc target =
                ref.path().equals(from.path()) ? from : workspace.docs().get(ref.path());
        if (target == null) {
            diagnostics.add(Diagnostics.referenceNotFound(ref.text(), ref.path(), unit.span()));
            return List.of();
        }
        // A whole-file reference (empty slug) is never ambiguous; a section reference is when more
        // than one heading in the target slugifies to the anchor it names.
        if (!ref.slug().isEmpty()) {
            List<Integer> named = target.headings().stream()
                    .filter(h -> Reference.slugify(h.text()).equals(ref.slug()))
                    .map(h -> h.span().startLine())
                    .toList();
            if (named.size() > 1) {
                diagnostics.add(Diagnostics.ambiguousAnchor(ref.text(), ref.path(), ref.slug(), named, unit.span()));
                return List.of();
            }
        }
        List<String> deeper = new ArrayList<>(chain);
        deeper.add(key);
        List<StepsUnit> out = new ArrayList<>();
        for (Ast.Example candidate : Reference.sectionCandidates(target, ref.slug())) {
            CandidateUnit planned = planCandidate(candidate, target, ctx, diagnostics);
            if (planned instanceof ReferenceUnit nested) {
                out.addAll(resolveReference(nested, target, ctx, workspace, diagnostics, deeper));
                continue;
            }
            // A header-bound table produces one example per row, which a spliced step list cannot
            // express; an `error` fence declares an outcome for an example, not for a reusable
            // fragment. Both are left out.
            if (planned instanceof StepsUnit su && su.matched()) {
                out.add(tagWithDoc(su, target.path(), from.path()));
            }
        }
        if (out.isEmpty()) diagnostics.add(Diagnostics.referenceEmpty(ref.text(), ref.path(), ref.slug(), unit.span()));
        return out;
    }

    /**
     * Carries the source document's identity on every spliced step, so a failure in a referenced
     * section reports spans against the file they were written in rather than the file being run.
     */
    private static StepsUnit tagWithDoc(StepsUnit unit, String docPath, String hostPath) {
        if (docPath.equals(hostPath)) return unit;
        List<PlannedStep> tagged = new ArrayList<>(unit.steps().size());
        for (PlannedStep step : unit.steps()) tagged.add(step.withDocPath(docPath));
        return new StepsUnit(
                unit.matched(),
                unit.precededByDelimiter(),
                unit.listItem(),
                unit.attached(),
                unit.key(),
                unit.scopeStack(),
                unit.span(),
                tagged,
                unit.tags(),
                unit.expectedOutcome(),
                unit.expectedErrorMessage());
    }

    private static CandidateUnit planCandidate(
            Ast.Example ex, Ast.Doc doc, PlanContext ctx, List<Diagnostics.Diagnostic> diagnostics) {
        Span.LineIndex lines = ctx.linesOf(doc);
        // A block whose whole text is a link to an oath section is a reference, not content: never
        // matched against step definitions, and never prose.
        if (!ex.body().isEmpty()) {
            String primaryText = Reference.textOf(ex.body().get(0));
            if (primaryText != null) {
                Reference.Ref ref = Reference.referenceOf(primaryText, doc.path());
                if (ref != null) {
                    return new ReferenceUnit(ref, ex.precededByDelimiter(), ex.scopeStack(), ex.span(), ex.tags());
                }
            }
        }

        boolean hadAmbiguous = false;
        List<Ast.Block> body = ex.body();

        // Pass 1: plan each text-bearing block and collect steps per body index.
        Map<Integer, List<PlannedStep>> stepsByBlock = new LinkedHashMap<>();
        for (int idx = 0; idx < body.size(); idx++) {
            Ast.Block block = body.get(idx);
            if (!isTextBearing(block)) continue;
            String text = textOf(block);
            BlockPlan result = planBlock(text, ctx);
            for (Ambiguity collision : result.ambiguities()) {
                Span span = liftSpan(lines, block, collision.matchStart(), collision.matchEnd());
                List<Diagnostics.Candidate> candidates =
                        new ArrayList<>(collision.candidates().size());
                for (Matcher.Hit c : collision.candidates()) {
                    candidates.add(new Diagnostics.Candidate(
                            c.expression(),
                            c.stepDef().expressionSourceFile(),
                            c.stepDef().expressionSourceLine()));
                }
                diagnostics.add(Diagnostics.ambiguousMatch(
                        Sentences.collapseSoftBreaks(text.substring(collision.matchStart(), collision.matchEnd())),
                        span,
                        candidates));
                hadAmbiguous = true;
            }
            if (!hadAmbiguous && !result.steps().isEmpty()) {
                List<PlannedStep> blockSteps = new ArrayList<>(result.steps().size());
                for (Matcher.Hit hit : result.steps()) {
                    List<Span> paramSpans = new ArrayList<>(hit.paramSpans().size());
                    for (Matcher.ParamSpan p : hit.paramSpans()) {
                        paramSpans.add(liftSpan(lines, block, p.start(), p.end()));
                    }
                    List<String> paramTexts = new ArrayList<>(hit.paramSpans().size());
                    for (Matcher.ParamSpan p : hit.paramSpans()) {
                        paramTexts.add(Sentences.collapseSoftBreaks(text.substring(p.start(), p.end())));
                    }
                    blockSteps.add(new PlannedStep(
                            Sentences.collapseSoftBreaks(text.substring(hit.matchStart(), hit.matchEnd())),
                            liftSpan(lines, block, hit.matchStart(), hit.matchEnd()),
                            paramSpans,
                            hit.stepDef(),
                            hit.args(),
                            hit.formats(),
                            null,
                            null,
                            paramTexts,
                            null));
                }
                stepsByBlock.put(idx, blockSteps);
            }
        }

        // Header-bound table: a table whose every header cell is named (whole word, case-sensitive)
        // in the matched paragraph above it iterates row by row. The matched step runs once per
        // data row, receiving the row as an object keyed by header cell, and each row becomes its
        // own example.
        HeaderBoundResult bound = hadAmbiguous ? null : detectHeaderBound(body, stepsByBlock, lines);
        if (bound != null) {
            HeaderBinding headerBinding = new HeaderBinding(
                    bound.step().matchSpan(), bound.headerSpans(), bound.step().stepDef());
            List<String> headerCells = bound.table().header().cells();
            List<PlannedExample> rows = new ArrayList<>(bound.table().rows().size());
            for (Ast.Row row : bound.table().rows()) {
                Map<String, String> rowObject = new LinkedHashMap<>();
                for (int i = 0; i < headerCells.size(); i++) {
                    rowObject.put(headerCells.get(i), cellAt(row, i));
                }
                List<Object> rowArgs = new ArrayList<>(bound.step().args());
                rowArgs.add(rowObject);
                PlannedStep rowStep = new PlannedStep(
                        bound.step().text(),
                        row.span(),
                        bound.step().paramSpans(),
                        bound.step().stepDef(),
                        rowArgs,
                        bound.step().formats(),
                        null,
                        null,
                        bound.step().paramTexts(),
                        bound.step().docPath());
                List<CellDiff.RowCheck> rowChecks = new ArrayList<>(headerCells.size());
                for (int i = 0; i < headerCells.size(); i++) {
                    rowChecks.add(new CellDiff.RowCheck(headerCells.get(i), cellAt(row, i), cellSpanAt(row, i)));
                }
                List<String> nestedScope = new ArrayList<>(ex.scopeStack());
                nestedScope.add(bound.step().text());
                String cells = String.join(" / ", row.cells());
                // Every row carries its binding paragraph's tags.
                rows.add(new PlannedExample(
                        cells,
                        cells,
                        nestedScope,
                        row.span(),
                        List.of(rowStep),
                        ex.tags(),
                        headerBinding,
                        rowChecks,
                        null,
                        null));
            }
            return new HeaderBoundUnit(rows);
        }

        // An ```error fence anywhere in this candidate marks it expected-to-fail and is consumed
        // here (never attached to a step as a doc string).
        Ast.Fence errorFence = null;
        for (Ast.Block b : body) {
            if (b instanceof Ast.Fence f && "error".equals(f.info())) {
                errorFence = f;
                break;
            }
        }

        // Pass 2: look for table/fence immediately after a step-bearing block.
        Map<Integer, Attachment> attachments = new LinkedHashMap<>();
        for (int idx = 1; idx < body.size(); idx++) {
            Ast.Block here = body.get(idx);
            if (here instanceof Ast.Table table && stepsByBlock.containsKey(idx - 1)) {
                Attachment prev = attachments.get(idx - 1);
                attachments.put(
                        idx - 1,
                        new Attachment(
                                table, prev == null ? null : prev.docString(), prev == null ? null : prev.image()));
            } else if (here instanceof Ast.Fence fence
                    && !"error".equals(fence.info())
                    && stepsByBlock.containsKey(idx - 1)) {
                Attachment prev = attachments.get(idx - 1);
                attachments.put(
                        idx - 1,
                        new Attachment(
                                prev == null ? null : prev.dataTable(), fence, prev == null ? null : prev.image()));
            } else if (here instanceof Ast.Image image && stepsByBlock.containsKey(idx - 1)) {
                Attachment prev = attachments.get(idx - 1);
                String mediaType = MediaType.mediaTypeOf(image.target());
                PlannedImage planned = new PlannedImage(
                        image.target(),
                        MediaType.isRelativeFile(image.target())
                                ? Reference.joinPosix(Reference.dirnamePosix(doc.path()), image.target())
                                : null,
                        mediaType,
                        image.alt(),
                        image.title(),
                        image.targetSpan(),
                        mediaType == null
                                ? null
                                : Comparators.find(ctx.registry().comparators(), mediaType));
                attachments.put(
                        idx - 1,
                        new Attachment(
                                prev == null ? null : prev.dataTable(),
                                prev == null ? null : prev.docString(),
                                planned));
            }
        }

        // Pass 3: rebuild final step list, applying attachments to the last step of each block.
        List<PlannedStep> finalSteps = new ArrayList<>();
        for (int idx = 0; idx < body.size(); idx++) {
            List<PlannedStep> stepsAtIdx = stepsByBlock.getOrDefault(idx, List.of());
            Attachment attachAt = attachments.get(idx);
            for (int s = 0; s < stepsAtIdx.size(); s++) {
                PlannedStep step = stepsAtIdx.get(s);
                if (s == stepsAtIdx.size() - 1 && attachAt != null) {
                    finalSteps.add(new PlannedStep(
                            step.text(),
                            step.matchSpan(),
                            step.paramSpans(),
                            step.stepDef(),
                            step.args(),
                            step.formats(),
                            attachAt.dataTable(),
                            attachAt.docString(),
                            step.paramTexts(),
                            step.docPath(),
                            attachAt.image()));
                } else {
                    finalSteps.add(step);
                }
            }
        }

        List<PlannedStep> runnableSteps = hadAmbiguous ? List.of() : finalSteps;

        // An `error` fence declares the candidate expected-to-fail, but here there's no runnable
        // step to produce that failure (nothing matched, or the match was ambiguous). That's an
        // author mistake, not silent Markdown — flag it.
        if (errorFence != null && runnableSteps.isEmpty()) {
            diagnostics.add(Diagnostics.errorFenceWithoutStep(errorFence.span()));
        }

        String expectedOutcome = null;
        String expectedErrorMessage = null;
        if (errorFence != null) {
            expectedOutcome = "fail";
            String trimmed = errorFence.body().strip();
            if (!trimmed.isEmpty()) expectedErrorMessage = trimmed;
        }

        return new StepsUnit(
                !runnableSteps.isEmpty(),
                ex.precededByDelimiter(),
                !ex.body().isEmpty() && ex.body().get(0) instanceof Ast.ListItem,
                ex.body().size() > 1,
                deriveExampleKey(body),
                ex.scopeStack(),
                ex.span(),
                runnableSteps,
                ex.tags(),
                expectedOutcome,
                expectedErrorMessage);
    }

    // -----------------------------------------------------------------------------------------
    // Internal: block-level planning
    // -----------------------------------------------------------------------------------------

    private record Ambiguity(int matchStart, int matchEnd, List<Matcher.Hit> candidates) {}

    private record BlockPlan(List<Matcher.Hit> steps, List<Ambiguity> ambiguities) {}

    private static BlockPlan planBlock(String text, PlanContext ctx) {
        List<Matcher.Hit> allSteps = new ArrayList<>();
        List<Ambiguity> allAmbiguities = new ArrayList<>();
        for (Sentences.Sentence sentence : Sentences.splitSentences(text)) {
            List<Matcher.Hit> hits = Matcher.findHits(sentence.text(), ctx.registry(), ctx.stepIndex());
            List<Matcher.Hit> adjusted = new ArrayList<>(hits.size());
            for (Matcher.Hit h : hits) {
                List<Matcher.ParamSpan> paramSpans =
                        new ArrayList<>(h.paramSpans().size());
                for (Matcher.ParamSpan p : h.paramSpans()) {
                    paramSpans.add(new Matcher.ParamSpan(
                            Sentences.blockOffset(sentence, p.start()), Sentences.blockOffset(sentence, p.end())));
                }
                adjusted.add(new Matcher.Hit(
                        h.expression(),
                        h.stepDef(),
                        Sentences.blockOffset(sentence, h.matchStart()),
                        Sentences.blockOffset(sentence, h.matchEnd()),
                        h.args(),
                        paramSpans,
                        h.formats()));
            }
            Matcher.ResolvedSteps resolved = Matcher.resolveHits(adjusted);
            if (resolved instanceof Matcher.Ambiguous ambiguous) {
                for (Matcher.AmbiguityCollision c : ambiguous.collisions()) {
                    allAmbiguities.add(new Ambiguity(c.matchStart(), c.matchEnd(), c.candidates()));
                }
            } else if (resolved instanceof Matcher.Ok ok && !ok.steps().isEmpty()) {
                allSteps.addAll(ok.steps());
            }
            // No keyword-led "missing step" detection — by design. Step-def generation is
            // selection-driven only, never inferred from sentence shape.
        }
        return new BlockPlan(List.copyOf(allSteps), List.copyOf(allAmbiguities));
    }

    // -----------------------------------------------------------------------------------------
    // Internal: header-bound table detection
    // -----------------------------------------------------------------------------------------

    private record HeaderBoundResult(Ast.Table table, PlannedStep step, List<Span> headerSpans) {}

    /**
     * Finds the first table in this example whose every header cell appears as a whole word
     * (case-sensitive) in the step-bearing block immediately above it. Returns that table together
     * with the step it binds to (the block's last matched step — the one a trailing table would
     * otherwise attach to).
     */
    private static HeaderBoundResult detectHeaderBound(
            List<Ast.Block> body, Map<Integer, List<PlannedStep>> stepsByBlock, Span.LineIndex lines) {
        for (int idx = 1; idx < body.size(); idx++) {
            Ast.Block here = body.get(idx);
            if (!(here instanceof Ast.Table table)) continue;
            Ast.Block above = body.get(idx - 1);
            if (!isTextBearing(above)) continue;
            List<PlannedStep> steps = stepsByBlock.get(idx - 1);
            if (steps == null || steps.isEmpty()) continue;
            String aboveText = textOf(above);
            List<String> headerCells = table.header().cells();
            int[] offsets = new int[headerCells.size()];
            boolean anyMissing = false;
            for (int i = 0; i < headerCells.size(); i++) {
                offsets[i] = wordOffset(aboveText, headerCells.get(i));
                if (offsets[i] < 0) anyMissing = true;
            }
            if (anyMissing) continue;
            List<Span> headerSpans = new ArrayList<>(headerCells.size());
            for (int i = 0; i < headerCells.size(); i++) {
                headerSpans.add(liftSpan(
                        lines,
                        above,
                        offsets[i],
                        offsets[i] + headerCells.get(i).length()));
            }
            return new HeaderBoundResult(table, steps.get(steps.size() - 1), List.copyOf(headerSpans));
        }
        return null;
    }

    /** Offset of {@code word} in {@code haystack} as a whole word (case-sensitive), or -1. */
    private static int wordOffset(String haystack, String word) {
        String escaped = escapeRegex(word);
        Pattern pattern = Pattern.compile("(?<![\\p{L}\\p{N}_])" + escaped + "(?![\\p{L}\\p{N}_])");
        java.util.regex.Matcher m = pattern.matcher(haystack);
        return m.find() ? m.start() : -1;
    }

    private static String escapeRegex(String s) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (".*+?^${}()|[]\\".indexOf(c) >= 0) sb.append('\\');
            sb.append(c);
        }
        return sb.toString();
    }

    // -----------------------------------------------------------------------------------------
    // Internal: attachments (pass 2/3 support)
    // -----------------------------------------------------------------------------------------

    private record Attachment(Ast.Table dataTable, Ast.Fence docString, PlannedImage image) {}

    // -----------------------------------------------------------------------------------------
    // Internal: example keys
    // -----------------------------------------------------------------------------------------

    static String deriveExampleKey(List<Ast.Block> body) {
        Ast.Block primary = null;
        for (Ast.Block b : body) {
            if (isTextBearing(b)) {
                primary = b;
                break;
            }
        }
        if (primary == null) return "";
        // The entire paragraph is the key — an example is often a paragraph where only some
        // sentences match steps, and the narration around them is part of what identifies it.
        // Hard line breaks inside the paragraph collapse to single spaces (a key must be one line:
        // varar.lock stores one per line), and a single trailing . ! ? is stripped; embedded
        // terminators (e.g. inside `i.e.` or a quoted string) are left alone.
        return stripTerminator(textOf(primary).replaceAll("\\s+", " ").trim());
    }

    // -----------------------------------------------------------------------------------------
    // Internal: block text/span helpers
    // -----------------------------------------------------------------------------------------

    private static boolean isTextBearing(Ast.Block block) {
        return block instanceof Ast.Paragraph || block instanceof Ast.ListItem || block instanceof Ast.Blockquote;
    }

    /** Text of a text-bearing block. Throws if {@code block} isn't one — call sites always check. */
    private static String textOf(Ast.Block block) {
        return switch (block) {
            case Ast.Paragraph p -> p.text();
            case Ast.ListItem l -> l.text();
            case Ast.Blockquote b -> b.text();
            default -> throw new IllegalStateException("not a text-bearing block: " + block);
        };
    }

    private static String cellAt(Ast.Row row, int i) {
        return i < row.cells().size() ? row.cells().get(i) : "";
    }

    private static Span cellSpanAt(Ast.Row row, int i) {
        return i < row.cellSpans().size() ? row.cellSpans().get(i) : row.span();
    }

    /**
     * Maps a {@code [blockStart, blockEnd)} UTF-16 offset range within a block's text back to a
     * source-document {@link Span}, via that block's {@code segmentMap}. Non-text-bearing blocks
     * (which carry no segment map) return their own span unchanged — mirrors {@code liftSpan}'s
     * defensive fallback in plan.ts.
     */
    private static Span liftSpan(Span.LineIndex lines, Ast.Block block, int blockStart, int blockEnd) {
        List<Ast.SegmentOffset> segmentMap =
                switch (block) {
                    case Ast.Paragraph p -> p.segmentMap();
                    case Ast.ListItem l -> l.segmentMap();
                    case Ast.Blockquote b -> b.segmentMap();
                    default -> null;
                };
        if (segmentMap == null) return spanOf(block);
        return liftFromSegmentMap(lines, segmentMap, blockStart, blockEnd);
    }

    private static Span liftFromSegmentMap(
            Span.LineIndex lines, List<Ast.SegmentOffset> segmentMap, int blockStart, int blockEnd) {
        int start = liftSegmentOffset(segmentMap, blockStart);
        int end = liftSegmentOffset(segmentMap, blockEnd);
        return Span.spanAt(lines, start, end);
    }

    private static int liftSegmentOffset(List<Ast.SegmentOffset> segmentMap, int textOffset) {
        Ast.SegmentOffset best = segmentMap.isEmpty() ? null : segmentMap.get(0);
        for (Ast.SegmentOffset entry : segmentMap) {
            if (entry.textOffset() <= textOffset) best = entry;
        }
        if (best == null) throw new IllegalStateException("empty segmentMap");
        return best.sourceOffset() + (textOffset - best.textOffset());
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
