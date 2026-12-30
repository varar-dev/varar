using System.Collections.Immutable;
using System.Text.RegularExpressions;

namespace Varar.Core;

/// <summary>A doc string attached to a step (<c>content</c> includes the trailing newline).</summary>
public sealed record DocString(string Content, string ContentType, Span Span);

/// <param name="ParamTexts">
/// The notation each parameter matched, sliced at plan time from the document the step was WRITTEN
/// in. Consumers must use this rather than slicing the running oath's source: a step a reference
/// block spliced in (ADR 0016) has spans in a different document.
/// </param>
/// <param name="DocPath">
/// Set only on such a spliced step: the document its spans belong to. Null means the example's own.
/// </param>
public sealed record PlannedStep(
    string Text,
    Span MatchSpan,
    ImmutableArray<Span> ParamSpans,
    StepRegistration StepDef,
    ImmutableArray<Value> Args,
    ImmutableArray<ParameterFormat?> Formats,
    Table? DataTable = null,
    DocString? DocString = null,
    ImmutableArray<string> ParamTexts = default,
    string? DocPath = null,
    PlannedImage? Image = null);

/// <summary>
/// The image block after a step (ADR 0023): the last argument of the handler, and for a sensor its
/// last comparison slot.
/// </summary>
/// <param name="Target">The link destination exactly as the oath has it.</param>
/// <param name="Path">The file, from the workspace root: the target resolved against the oath. The
/// root is the directory <c>varar.config.json</c> is in, and a path that starts with <c>../</c>
/// climbs out of it. Null when the target is not a relative file. Either fails the step when it
/// runs.</param>
/// <param name="MediaType">What the extension says the image is; null when it does not say, which
/// fails the step when it runs.</param>
/// <param name="Span">The target as written: where a mismatch is anchored.</param>
/// <param name="Comparator">The project's comparator for <paramref name="MediaType"/>, resolved
/// here like a step's definition is. Null when the project registered none for it.</param>
public sealed record PlannedImage(
    string Target,
    string? Path,
    string? MediaType,
    string Alt,
    string? Title,
    Span Span,
    ComparatorRegistration? Comparator);

public sealed record HeaderBinding(
    Span MatchSpan,
    ImmutableArray<Span> ParamSpans,
    ImmutableArray<Span> HeaderCellSpans,
    StepRegistration StepDef);

/// <summary>One planned example.</summary>
/// <param name="Name">
/// What a report shows (ADR 0017): the innermost heading, <c>heading › first sentence</c> when
/// several examples share it, numbered when still equal. Presentation only — never an identity.
/// </param>
/// <param name="Key">
/// The example's identity: its first paragraph's normalised text (see
/// <see cref="Plan.DeriveExampleKey"/>). Stable under heading edits and renumbering.
/// </param>
public sealed record PlannedExample(
    string Name,
    string Key,
    ImmutableArray<string> ScopeStack,
    Span Span,
    ImmutableArray<PlannedStep> Steps,
    HeaderBinding? HeaderBinding = null,
    ImmutableArray<RowCheck> RowChecks = default,
    bool ExpectedFail = false,
    string? ExpectedErrorMessage = null,
    ImmutableArray<string> Tags = default)
{
    /// <summary>
    /// The example's tags (ADR 0020): those of the paragraphs it is made of, of the sections
    /// enclosing it and of the oath — sorted, de-duplicated. Not part of its name or key: adding or
    /// removing a tag is never drift.
    /// </summary>
    public ImmutableArray<string> Tags { get; init; } = Tags.IsDefault ? [] : Tags;
}

public sealed record ExecutionPlan(
    Doc Doc,
    ImmutableArray<PlannedExample> Examples,
    ImmutableArray<Diagnostic> Diagnostics,
    // The spans of the candidate paragraphs left out because a reference block consumes the section
    // they sit in (ADR 0016) — from this document or another. They run where they are referenced,
    // not here, so drift treats them as neither live nor drifted (#117).
    ImmutableArray<Span> Consumed);

/// <summary>Matching + planning. Port of <c>plan.ts</c>.</summary>
public static class Plan
{
    /// <param name="levels">
    /// The level of each configurable diagnostic: varar.config.json's <c>diagnostics</c>. A code
    /// left out — or no map at all — has its default level.
    /// </param>
    public static ExecutionPlan Run(
        Doc doc,
        Registry registry,
        OathWorkspace workspace,
        ImmutableDictionary<DiagnosticCode, DiagnosticLevel>? levels = null)
    {
        var diagnostics = ImmutableArray.CreateBuilder<Diagnostic>();
        var ctx = new PlanContext(registry);

        // A section another oath references stops being a standalone example: it runs where it is
        // referenced, not here (ADR 0016).
        bool Consumed(Example ex) =>
            workspace.Referenced.Contains(Reference_.SectionKey(doc.Path, string.Empty))
            || ex.ScopeStack.Any(h => workspace.Referenced.Contains(Reference_.SectionKey(doc.Path, Reference_.Slugify(h))));

        // Phase 1: plan each candidate paragraph independently into a "unit".
        var units = doc.Examples
            .Select((ex, index) => (ex, index))
            .Where(c => !Consumed(c.ex))
            .Select(c => (Unit: PlanCandidate(c.ex, doc, ctx, diagnostics), Index: c.index))
            .ToList();

        // ADR 0020: the candidates a tag comment sits directly above, and that comment's span, to
        // report a tag that ends up tagging nothing or merging into the example before it.
        var taggedBy = new Dictionary<int, Span>();
        foreach (var c in doc.TagComments)
        {
            if (c.Target == "nothing")
            {
                diagnostics.Add(Varar.Core.Diagnostics.TagAttachesToNothing(c.Span));
            }

            if (c.Target == "example" && c.Example is { } example)
            {
                taggedBy[example] = c.Span;
            }
        }

        // Phase 2: group adjacent candidates into examples. A matching candidate starts a new
        // example, unless the candidate before it leaves the example open (ADR 0022): one that ends
        // with a table or doc string, a reference block, or a list item when this one is a list item
        // too. A reference block itself always joins the open example. A heading or `---` between
        // two candidates always starts a new one. A non-matching candidate (prose) is a delimiter:
        // it closes the open example and is dropped. A header-bound table candidate is standalone —
        // it already emits one example per row.
        var examples = ImmutableArray.CreateBuilder<PlannedExample>();
        MergedExample? open = null;

        // What the last candidate of the open example lets join it.
        var carry = Carry.None;

        bool Joins(StepsUnit unit) =>
            open is not null
            && !unit.PrecededByDelimiter
            && (carry == Carry.Any || (carry == Carry.List && unit.ListItem));

        void Flush()
        {
            if (open is not null)
            {
                examples.Add(FinishMerged(open, ctx.LinesOf(doc)));
            }

            open = null;
            carry = Carry.None;
        }

        foreach (var (unit, index) in units)
        {
            Span? tagComment = taggedBy.TryGetValue(index, out var tagSpan) ? tagSpan : null;
            switch (unit)
            {
                case HeaderBoundUnit hb:
                    Flush();
                    examples.AddRange(hb.Rows);
                    break;

                case ReferenceUnit ru:
                    {
                        // Splice the referenced section's steps in at this position. Only the reference
                        // block itself is subject to the delimiter rule; everything it splices in
                        // belongs to the same sequence, so a section of several paragraphs stays one
                        // example.
                        var resolved = ResolveReference(ru, doc, ctx, workspace, diagnostics, []);
                        for (int i = 0; i < resolved.Count; i++)
                        {
                            MergedExample current;
                            if (open is not null && (i > 0 || !ru.PrecededByDelimiter))
                            {
                                MergeInto(open, resolved[i], fromReference: true);
                                if (i == 0)
                                {
                                    // The reference block's own tags join the open example.
                                    open.Tags = Structurer.Union(open.Tags, ru.Tags);
                                    if (tagComment is { } span)
                                    {
                                        diagnostics.Add(Varar.Core.Diagnostics.TagMergesIntoExample(span));
                                    }
                                }

                                current = open;
                            }
                            else
                            {
                                Flush();
                                current = StartMerged(resolved[i]);

                                // An example that OPENS with a reference is keyed by its own first
                                // matching paragraph, not by the section it pulls in, and it sits
                                // under THIS document's headings, not the section's.
                                current.KeyFromReference = true;
                                current.ScopeStack = ru.ScopeStack;
                                current.StartOffset = ru.Span.StartOffset;

                                // A referenced section lends its steps, not its tags.
                                current.Tags = ru.Tags;
                                open = current;
                            }

                            // A spliced unit's span is in the referenced document; the example's
                            // span is in this one. It ends at the reference block until a later
                            // paragraph of the example's own extends it.
                            current.EndOffset = ru.Span.EndOffset;
                        }

                        // An example goes on after a reference block, whatever it spliced in.
                        if (open is not null)
                        {
                            carry = Carry.Any;
                        }

                        break;
                    }

                case StepsUnit { Matched: false }:
                    // Prose paragraph — a delimiter. Drop it and end the open example. A tag
                    // comment above it tags nothing.
                    if (tagComment is { } proseTag)
                    {
                        diagnostics.Add(Varar.Core.Diagnostics.TagAttachesToNothing(proseTag));
                    }

                    Flush();
                    break;

                case StepsUnit su when open is not null && Joins(su):
                    MergeInto(open, su, fromReference: false);
                    if (tagComment is { } mergedTag)
                    {
                        diagnostics.Add(Varar.Core.Diagnostics.TagMergesIntoExample(mergedTag));
                    }

                    carry = CarryAfter(su);
                    break;

                case StepsUnit su:
                    Flush();
                    open = StartMerged(su);
                    carry = CarryAfter(su);
                    break;
            }
        }

        Flush();

        // A tag comment above a heading tags a section; one that covers no example tags nothing
        // (#220). A section a reference consumes runs where it is referenced, so its candidates
        // still count as covered.
        var starts = examples.Select(ex => ex.Span.StartOffset)
            .Concat(doc.Examples.Where(Consumed).Select(ex => ex.Span.StartOffset))
            .ToList();
        foreach (var c in doc.TagComments)
        {
            if (c.Target != "section")
            {
                continue;
            }

            var (from, to) = SectionRange(doc, c.Span.EndOffset);
            if (!starts.Any(offset => from <= offset && offset < to))
            {
                diagnostics.Add(Diagnostics.TagCoversNoExample(c.Span));
            }
        }

        // An oath in which nothing runs (#220): reported last, and only when no reference runs its
        // paragraphs elsewhere and no other error already explains why nothing was planned.
        if (examples.Count == 0
            && !doc.Examples.Any(Consumed)
            && !diagnostics.Any(d => d.Severity == Severity.Error))
        {
            diagnostics.Add(Varar.Core.Diagnostics.OathWithoutExamples(AnchorSpan(doc)));
        }

        diagnostics.AddRange(ExamplesWithoutSensor(examples, diagnostics, levels));

        // A table or fence that doesn't attach to a step is just Markdown content, not a mistake —
        // it produces no diagnostic.
        return new ExecutionPlan(
            doc,
            NameExamples(examples.ToImmutable()),
            diagnostics.ToImmutable(),
            [.. doc.Examples.Where(Consumed).Select(ex => ex.Span)]);
    }

    // The offsets a section spans: from the first heading at or after `offset` to the next heading
    // of the same or a higher level, or the end of the document.
    private static (int From, int To) SectionRange(Doc doc, int offset)
    {
        for (var i = 0; i < doc.Headings.Length; i++)
        {
            var heading = doc.Headings[i];
            if (heading.Span.StartOffset < offset)
            {
                continue;
            }

            var later = doc.Headings.Skip(i + 1).FirstOrDefault(h => h.Level <= heading.Level);
            return (heading.Span.StartOffset, later?.Span.StartOffset ?? int.MaxValue);
        }

        return (offset, offset);
    }

    // Every example in which each step is a stimulus (#220), at the configured level. Not reported
    // for an expected-to-fail example, whose failure is the outcome, or while the oath has an error:
    // an ambiguous sentence is not planned, and it may be the sensor. A step with no role settles
    // nothing, so an example holding one is left alone. The rows of a header-bound table share one
    // diagnostic, at their binding paragraph.
    private static List<Diagnostic> ExamplesWithoutSensor(
        IReadOnlyList<PlannedExample> examples,
        IReadOnlyList<Diagnostic> diagnostics,
        ImmutableDictionary<DiagnosticCode, DiagnosticLevel>? levels)
    {
        var found = new List<Diagnostic>();
        var level = Varar.Core.Diagnostics.LevelOf(levels, DiagnosticCode.ExampleWithoutSensor);
        if (level == DiagnosticLevel.Off || diagnostics.Any(d => d.Severity == Severity.Error))
        {
            return found;
        }

        var severity = level == DiagnosticLevel.Error ? Severity.Error : Severity.Warning;
        var seen = new HashSet<int>();
        foreach (var ex in examples)
        {
            if (ex.ExpectedFail || !ex.Steps.All(step => step.StepDef.Kind == StepKind.Stimulus))
            {
                continue;
            }

            var span = ex.HeaderBinding?.MatchSpan ?? ex.Span;
            if (seen.Add(span.StartOffset))
            {
                found.Add(Varar.Core.Diagnostics.ExampleWithoutSensor(span, severity));
            }
        }

        return found;
    }

    // Where a diagnostic about the whole oath points: its first heading, else its first paragraph,
    // else the start of the file.
    private static Span AnchorSpan(Doc doc) =>
        !doc.Headings.IsDefaultOrEmpty ? doc.Headings[0].Span
        : !doc.Examples.IsDefaultOrEmpty ? doc.Examples[0].Span
        : new Span(0, 0, 1, 1, 1, 1);

    // ADR 0017 §1. Name every example of one oath, in document order. A header-bound row keeps its
    // cell name. Any other example is named by its innermost heading when it is the only example
    // under that heading chain, by `heading › first sentence` when it shares the chain, and by its
    // first sentence when no heading encloses it. Names still equal after that get ` (2)`, ` (3)` …
    // in document order.
    private static ImmutableArray<PlannedExample> NameExamples(ImmutableArray<PlannedExample> examples)
    {
        static string ChainOf(PlannedExample ex) => string.Join('\u0000', ex.ScopeStack);

        var sharing = examples
            .Where(ex => ex.HeaderBinding is null)
            .GroupBy(ChainOf, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.Count(), StringComparer.Ordinal);
        var seen = new Dictionary<string, int>(StringComparer.Ordinal);
        return [.. examples.Select(ex =>
        {
            var baseName = ex.HeaderBinding is not null
                ? ex.Name
                : BaseName(ex, sharing.GetValueOrDefault(ChainOf(ex)));
            int n = seen.GetValueOrDefault(baseName) + 1;
            seen[baseName] = n;
            return ex with { Name = n == 1 ? baseName : $"{baseName} ({n})" };
        })];
    }

    private static string BaseName(PlannedExample ex, int sharingChain)
    {
        if (ex.ScopeStack.IsDefaultOrEmpty)
        {
            return FirstSentence(ex.Key);
        }

        var heading = ex.ScopeStack[^1];
        return sharingChain > 1 ? $"{heading} › {FirstSentence(ex.Key)}" : heading;
    }

    // The first sentence of an example's key, split as steps are, without its terminator.
    private static string FirstSentence(string key)
    {
        var sentences = Sentences.Split(key);
        var first = sentences.IsDefaultOrEmpty ? key : sentences[0].Text;
        return Regex.Replace(first, @"[.!?]$", string.Empty);
    }

    // What one Run call derives once and every candidate then shares: the index that narrows which
    // steps a sentence is tried against, and a line index per document spans are taken from — the
    // planned one, plus any a reference block reaches into. Deriving either per sentence or per span
    // is what made planning cost sentences × steps and spans × document length (#130). The memo is
    // local to one Run call, so Run stays a pure function of its arguments.
    private sealed class PlanContext(Registry registry)
    {
        private readonly Dictionary<Doc, LineIndex> lines = new(ReferenceEqualityComparer.Instance);

        public Registry Registry { get; } = registry;

        public StepIndex StepIndex { get; } = StepIndex.Create(registry.Steps);

        public LineIndex LinesOf(Doc doc)
        {
            if (!lines.TryGetValue(doc, out var known))
            {
                known = LineIndex.Of(doc.Source);
                lines[doc] = known;
            }

            return known;
        }
    }

    // A step-bearing candidate accumulating into one example while adjacent matching candidates
    // keep merging in.
    private sealed class MergedExample
    {
        public required string Key { get; set; }

        public required ImmutableArray<string> ScopeStack { get; set; }

        public required int StartOffset { get; set; }

        public required int EndOffset { get; set; }

        public required List<PlannedStep> Steps { get; init; }

        public required ImmutableArray<string> Tags { get; set; }

        public bool ExpectedFail { get; set; }

        public string? ExpectedErrorMessage { get; set; }

        /// <summary>
        /// True while the key came from a spliced (referenced) paragraph and is waiting to be
        /// replaced by the example's own first matching paragraph.
        /// </summary>
        public bool KeyFromReference { get; set; }
    }

    // One candidate paragraph, planned in isolation.
    private abstract record CandidateUnit;

    private sealed record HeaderBoundUnit(ImmutableArray<PlannedExample> Rows) : CandidateUnit;

    // A reference block: its whole text is a link to an oath section, whose steps are spliced in
    // here (ADR 0016). Never prose, so it does not close the open example.
    private sealed record ReferenceUnit(
        Reference Reference,
        bool PrecededByDelimiter,
        Span Span,
        ImmutableArray<string> ScopeStack,
        ImmutableArray<string> Tags) : CandidateUnit;

    private sealed record StepsUnit(
        bool Matched,
        bool PrecededByDelimiter,
        string Key,
        ImmutableArray<string> ScopeStack,
        Span Span,
        ImmutableArray<PlannedStep> Steps,
        bool ExpectedFail,
        string? ExpectedErrorMessage,
        ImmutableArray<string> Tags,

        // The candidate is a list item: the next item of the list joins it.
        bool ListItem,

        // A table or doc string follows the candidate's text: the next matching candidate joins it.
        bool Attached) : CandidateUnit;

    // What may join the open example after its last candidate (ADR 0022): any matching candidate,
    // only a list item, or nothing.
    private enum Carry
    {
        None,
        List,
        Any,
    }

    private static Carry CarryAfter(StepsUnit unit) =>
        unit.Attached ? Carry.Any : unit.ListItem ? Carry.List : Carry.None;

    private static MergedExample StartMerged(StepsUnit unit) => new()
    {
        Key = unit.Key,
        ScopeStack = unit.ScopeStack,
        StartOffset = unit.Span.StartOffset,
        EndOffset = unit.Span.EndOffset,
        Steps = [.. unit.Steps],
        Tags = unit.Tags,
        ExpectedFail = unit.ExpectedFail,
        ExpectedErrorMessage = unit.ExpectedErrorMessage,
    };

    private static void MergeInto(MergedExample open, StepsUnit unit, bool fromReference)
    {
        if (open.KeyFromReference && !fromReference)
        {
            open.Key = unit.Key;
            open.ScopeStack = unit.ScopeStack;
            open.KeyFromReference = false;
        }

        open.EndOffset = unit.Span.EndOffset;
        open.Steps.AddRange(unit.Steps);

        // A spliced paragraph's tags belong to the section it was written in.
        if (!fromReference)
        {
            open.Tags = Structurer.Union(open.Tags, unit.Tags);
        }

        // Any error fence in a merged part marks the whole example expected-to-fail; keep the first
        // message we see.
        if (unit.ExpectedFail)
        {
            open.ExpectedFail = true;
            if (open.ExpectedErrorMessage is null && unit.ExpectedErrorMessage is not null)
            {
                open.ExpectedErrorMessage = unit.ExpectedErrorMessage;
            }
        }
    }

    private static PlannedExample FinishMerged(MergedExample open, LineIndex lines) => new(
        open.Key, // named once the whole oath is planned (NameExamples)
        open.Key,
        open.ScopeStack,
        Span.At(lines, open.StartOffset, open.EndOffset),
        [.. open.Steps],
        ExpectedFail: open.ExpectedFail,
        ExpectedErrorMessage: open.ExpectedErrorMessage,
        Tags: open.Tags);

    // Plan a single candidate paragraph (plus its attached tables/fences) in isolation. Emits
    // ambiguity / error-fence diagnostics into <paramref name="diagnostics"/>.
    /// <summary>
    /// Resolve one reference block into the step-bearing units of the section it names,
    /// recursively: a referenced section may itself contain reference blocks, to any depth (ADR
    /// 0016 leaves depth to the author's judgement). <paramref name="chain"/> carries the sections
    /// currently being resolved so a repeat is reported as a cycle instead of recursing forever.
    /// </summary>
    private static List<StepsUnit> ResolveReference(
        ReferenceUnit unit,
        Doc from,
        PlanContext ctx,
        OathWorkspace workspace,
        ImmutableArray<Diagnostic>.Builder diagnostics,
        ImmutableList<string> chain)
    {
        var reference = unit.Reference;
        var key = Reference_.SectionKey(reference.Path, reference.Slug);
        if (chain.Contains(key))
        {
            diagnostics.Add(Varar.Core.Diagnostics.ReferenceCycle(chain.Add(key), unit.Span));
            return [];
        }

        // A same-file reference resolves against the document being planned, which is not
        // necessarily in the workspace.
        Doc? target = reference.Path == from.Path
            ? from
            : workspace.Docs.TryGetValue(reference.Path, out var found) ? found : null;
        if (target is null)
        {
            diagnostics.Add(Varar.Core.Diagnostics.ReferenceNotFound(reference.Text, reference.Path, unit.Span));
            return [];
        }

        // An anchor that names two headings could mean either section, so it means neither. A
        // whole-file reference (empty slug) names no heading and is never ambiguous.
        if (reference.Slug.Length > 0)
        {
            var named = target.Headings.Where(h => Reference_.Slugify(h.Text) == reference.Slug).ToList();
            if (named.Count > 1)
            {
                diagnostics.Add(Varar.Core.Diagnostics.AmbiguousAnchor(
                    reference.Text,
                    reference.Path,
                    reference.Slug,
                    named.Select(h => h.Span.StartLine),
                    unit.Span));
                return [];
            }
        }

        var result = new List<StepsUnit>();
        foreach (var candidate in Reference_.SectionCandidates(target, reference.Slug))
        {
            switch (PlanCandidate(candidate, target, ctx, diagnostics))
            {
                case ReferenceUnit nested:
                    result.AddRange(ResolveReference(nested, target, ctx, workspace, diagnostics, chain.Add(key)));
                    break;

                // A header-bound table produces one example per row, which a spliced step list
                // cannot express; an `error` fence declares an outcome for an example, not for a
                // reusable fragment. Both are left out.
                case StepsUnit { Matched: true } planned:
                    result.Add(TagWithDoc(planned, target.Path, from.Path));
                    break;
            }
        }

        if (result.Count == 0)
        {
            diagnostics.Add(Varar.Core.Diagnostics.ReferenceEmpty(
                reference.Text, reference.Path, reference.Slug, unit.Span));
        }

        return result;
    }

    // Carry the source document's identity on every spliced step, so a failure in a referenced
    // section reports spans against the file they were written in rather than the file being run.
    private static StepsUnit TagWithDoc(StepsUnit unit, string docPath, string hostPath) =>
        docPath == hostPath
            ? unit
            : unit with { Steps = [.. unit.Steps.Select(s => s with { DocPath = docPath })] };

    private static CandidateUnit PlanCandidate(
        Example ex,
        Doc doc,
        PlanContext ctx,
        ImmutableArray<Diagnostic>.Builder diagnostics)
    {
        var lines = ctx.LinesOf(doc);

        // A block whose whole text is a link to an oath section is a reference, not content: never
        // matched against step definitions, and never prose.
        if (ex.Body.Length > 0
            && Reference_.TextOf(ex.Body[0]) is { } primaryText
            && Reference_.ReferenceOf(primaryText, doc.Path) is { } reference)
        {
            return new ReferenceUnit(reference, ex.PrecededByDelimiter, ex.Span, ex.ScopeStack, ex.Tags);
        }

        bool hadAmbiguous = false;

        // Pass 1: plan each text-bearing block, collecting steps per body index.
        var stepsByBlock = new Dictionary<int, List<PlannedStep>>();
        for (int idx = 0; idx < ex.Body.Length; idx++)
        {
            var block = ex.Body[idx];
            var blockText = BlockText(block);
            if (blockText is null)
            {
                continue;
            }

            var result = PlanBlock(blockText, ctx);
            foreach (var collision in result.Ambiguities)
            {
                var span = LiftSpan(lines, block, collision.MatchStart, collision.MatchEnd);
                diagnostics.Add(Varar.Core.Diagnostics.AmbiguousMatch(
                    Sentences.CollapseSoftBreaks(Scanner.Slice(blockText, collision.MatchStart, collision.MatchEnd)),
                    span,
                    [.. collision.Candidates
                        .Select(c => new Candidate(c.Expression, c.StepDef.ExpressionSourceFile, c.StepDef.ExpressionSourceLine))]));
                hadAmbiguous = true;
            }

            if (!hadAmbiguous && result.Steps.Length > 0)
            {
                stepsByBlock[idx] = result.Steps.Select(hit => new PlannedStep(
                    Sentences.CollapseSoftBreaks(Scanner.Slice(blockText, hit.MatchStart, hit.MatchEnd)),
                    LiftSpan(lines, block, hit.MatchStart, hit.MatchEnd),
                    [.. hit.ParamSpans.Select(p => LiftSpan(lines, block, p.Start, p.End))],
                    hit.StepDef,
                    hit.Args,
                    hit.Formats,
                    ParamTexts: [.. hit.ParamSpans.Select(p => Sentences.CollapseSoftBreaks(Scanner.Slice(blockText, p.Start, p.End)))])).ToList();
            }
        }

        // Header-bound table: a table whose every header cell is named in the paragraph above it
        // iterates row by row, each row its own example.
        var bound = !hadAmbiguous ? DetectHeaderBound(ex, stepsByBlock, lines) : null;
        if (bound is not null)
        {
            var headerBinding = new HeaderBinding(
                bound.Step.MatchSpan,
                bound.HeaderSpans,
                bound.Table.Header.CellSpans,
                bound.Step.StepDef);

            var rows = ImmutableArray.CreateBuilder<PlannedExample>();
            foreach (var row in bound.Table.Rows)
            {
                var rowObject = Value.Map(bound.Table.Header.Cells.Select((cell, i) =>
                    new KeyValuePair<string, Value>(cell, Value.Of(i < row.Cells.Length ? row.Cells[i] : string.Empty))));

                var rowStep = bound.Step with
                {
                    MatchSpan = row.Span,
                    Args = bound.Step.Args.Add(rowObject),
                };

                ImmutableArray<RowCheck> rowChecks = [.. bound.Table.Header.Cells.Select((column, i) => new RowCheck(
                    column,
                    i < row.Cells.Length ? row.Cells[i] : string.Empty,
                    i < row.CellSpans.Length ? row.CellSpans[i] : row.Span))];

                var cells = string.Join(" / ", row.Cells);
                rows.Add(new PlannedExample(
                    cells,
                    cells,
                    ex.ScopeStack.Add(bound.Step.Text),
                    row.Span,
                    [rowStep],
                    headerBinding,
                    rowChecks,
                    Tags: ex.Tags)); // every row carries its binding paragraph's tags
            }

            return new HeaderBoundUnit(rows.ToImmutable());
        }

        // An `error` fence marks the candidate expected-to-fail (consumed here, never a doc string).
        var errorFence = ex.Body.OfType<Fence>().FirstOrDefault(f => f.Info == "error");

        // Pass 2: table/fence/image immediately after a step-bearing block.
        var attachments = new Dictionary<int, (Table? DataTable, DocString? DocString, PlannedImage? Image)>();
        for (int idx = 1; idx < ex.Body.Length; idx++)
        {
            var here = ex.Body[idx];
            if (here is Table table && stepsByBlock.ContainsKey(idx - 1))
            {
                var prev = attachments.GetValueOrDefault(idx - 1);
                attachments[idx - 1] = (table, prev.DocString, prev.Image);
            }
            else if (here is Fence fence && fence.Info != "error" && stepsByBlock.ContainsKey(idx - 1))
            {
                var prev = attachments.GetValueOrDefault(idx - 1);
                attachments[idx - 1] = (prev.DataTable, new DocString(fence.Body, fence.Info, fence.BodySpan), prev.Image);
            }
            else if (here is Image image && stepsByBlock.ContainsKey(idx - 1))
            {
                var prev = attachments.GetValueOrDefault(idx - 1);
                var mediaType = MediaTypes.MediaTypeOf(image.Target);
                attachments[idx - 1] = (prev.DataTable, prev.DocString, new PlannedImage(
                    image.Target,
                    MediaTypes.IsRelativeFile(image.Target)
                        ? Reference_.JoinPosix(Reference_.DirnamePosix(doc.Path), image.Target)
                        : null,
                    mediaType,
                    image.Alt,
                    image.Title,
                    image.TargetSpan,
                    mediaType is null ? null : Comparators.Find(ctx.Registry.Comparators, mediaType)));
            }
        }

        // Pass 3: rebuild the final step list, applying attachments to each block's last step.
        var finalSteps = ImmutableArray.CreateBuilder<PlannedStep>();
        for (int idx = 0; idx < ex.Body.Length; idx++)
        {
            if (!stepsByBlock.TryGetValue(idx, out var stepsAtIdx))
            {
                continue;
            }

            for (int s = 0; s < stepsAtIdx.Count; s++)
            {
                var step = stepsAtIdx[s];
                if (s == stepsAtIdx.Count - 1 && attachments.TryGetValue(idx, out var attach))
                {
                    finalSteps.Add(step with
                    {
                        DataTable = attach.DataTable,
                        DocString = attach.DocString,
                        Image = attach.Image,
                    });
                }
                else
                {
                    finalSteps.Add(step);
                }
            }
        }

        var runnableSteps = hadAmbiguous ? [] : finalSteps.ToImmutable();

        // An `error` fence declares the candidate expected-to-fail, but here there's no runnable
        // step to produce that failure (nothing matched, or the match was ambiguous). That's an
        // author mistake, not silent Markdown — flag it.
        if (errorFence is not null && runnableSteps.Length == 0)
        {
            diagnostics.Add(Varar.Core.Diagnostics.ErrorFenceWithoutStep(errorFence.Span));
        }

        bool expectedFail = errorFence is not null;
        string? expectedErrorMessage = errorFence is not null && errorFence.Body.Trim().Length > 0
            ? errorFence.Body.Trim()
            : null;

        return new StepsUnit(
            Matched: runnableSteps.Length > 0,
            PrecededByDelimiter: ex.PrecededByDelimiter,
            Key: DeriveExampleKey(ex.Body),
            ScopeStack: ex.ScopeStack,
            Span: ex.Span,
            Steps: runnableSteps,
            ExpectedFail: expectedFail,
            ExpectedErrorMessage: expectedErrorMessage,
            Tags: ex.Tags,
            ListItem: ex.Body.Length > 0 && ex.Body[0] is ListItem,
            Attached: ex.Body.Length > 1);
    }

    private sealed record BlockPlan(ImmutableArray<Hit> Steps, ImmutableArray<AmbiguityCollision> Ambiguities);

    private sealed record HeaderBound(Table Table, PlannedStep Step, ImmutableArray<Span> HeaderSpans);

    private static BlockPlan PlanBlock(string text, PlanContext ctx)
    {
        var allSteps = ImmutableArray.CreateBuilder<Hit>();
        var allAmbiguities = ImmutableArray.CreateBuilder<AmbiguityCollision>();
        foreach (var sentence in Sentences.Split(text))
        {
            var hits = Matcher.FindHits(sentence.Text, ctx.Registry, ctx.StepIndex);
            var adjusted = hits.Select(h => h with
            {
                MatchStart = Sentences.BlockOffset(sentence, h.MatchStart),
                MatchEnd = Sentences.BlockOffset(sentence, h.MatchEnd),
                ParamSpans = [.. h.ParamSpans.Select(p => new ParamSpan(Sentences.BlockOffset(sentence, p.Start), Sentences.BlockOffset(sentence, p.End)))],
            }).ToImmutableArray();

            switch (Matcher.ResolveHits(adjusted))
            {
                case ResolvedSteps.Ambiguous ambiguous:
                    allAmbiguities.AddRange(ambiguous.Collisions);
                    break;
                case ResolvedSteps.Ok ok when ok.Steps.Length > 0:
                    allSteps.AddRange(ok.Steps);
                    break;
            }
        }

        return new BlockPlan(allSteps.ToImmutable(), allAmbiguities.ToImmutable());
    }

    private static HeaderBound? DetectHeaderBound(Example ex, Dictionary<int, List<PlannedStep>> stepsByBlock, LineIndex lines)
    {
        for (int idx = 1; idx < ex.Body.Length; idx++)
        {
            if (ex.Body[idx] is not Table table)
            {
                continue;
            }

            var above = ex.Body[idx - 1];
            var aboveText = BlockText(above);
            if (aboveText is null)
            {
                continue;
            }

            if (!stepsByBlock.TryGetValue(idx - 1, out var steps) || steps.Count == 0)
            {
                continue;
            }

            int[] offsets = [.. table.Header.Cells.Select(cell => WordOffset(aboveText, cell))];
            if (offsets.Any(o => o < 0))
            {
                continue;
            }

            ImmutableArray<Span> headerSpans =
                [.. table.Header.Cells.Select((cell, i) => LiftSpan(lines, above, offsets[i], offsets[i] + cell.Length))];
            return new HeaderBound(table, steps[^1], headerSpans);
        }

        return null;
    }

    // Offset of `word` in `haystack` as a whole word (case-sensitive), or -1.
    private static int WordOffset(string haystack, string word)
    {
        var escaped = Regex.Replace(word, @"[.*+?^${}()|[\]\\]", "\\$&");
        var m = Regex.Match(haystack, $"(?<![\\p{{L}}\\p{{N}}_]){escaped}(?![\\p{{L}}\\p{{N}}_])");
        return m.Success ? m.Index : -1;
    }

    /// <summary>
    /// An example's key (ADR 0017): its first paragraph's text, whitespace collapsed (a key is one
    /// line — <c>varar.lock</c> stores one per line), with a single trailing <c>.</c>/<c>!</c>/<c>?</c>
    /// stripped.
    /// </summary>
    public static string DeriveExampleKey(ImmutableArray<Block> body)
    {
        var primaryText = body.Select(BlockText).FirstOrDefault(t => t is not null);
        if (primaryText is null)
        {
            return string.Empty;
        }

        var collapsed = Regex.Replace(primaryText, @"\s+", " ").Trim();
        return Regex.Replace(collapsed, @"[.!?]$", string.Empty);
    }

    private static string? BlockText(Block block) => block switch
    {
        Paragraph p => p.Text,
        ListItem li => li.Text,
        Blockquote bq => bq.Text,
        _ => null,
    };

    private static Span LiftSpan(LineIndex lines, Block block, int blockStart, int blockEnd)
    {
        ImmutableArray<SegmentOffset> segmentMap = block switch
        {
            Paragraph p => p.SegmentMap,
            ListItem li => li.SegmentMap,
            Blockquote bq => bq.SegmentMap,
            _ => default,
        };

        if (segmentMap.IsDefault)
        {
            return block.Span;
        }

        int start = LiftSegmentOffset(segmentMap, blockStart);
        int end = LiftSegmentOffset(segmentMap, blockEnd);
        return Span.At(lines, start, end);
    }

    private static int LiftSegmentOffset(ImmutableArray<SegmentOffset> segmentMap, int textOffset)
    {
        var best = segmentMap[0];
        foreach (var entry in segmentMap)
        {
            if (entry.TextOffset <= textOffset)
            {
                best = entry;
            }
        }

        return best.SourceOffset + (textOffset - best.TextOffset);
    }
}
