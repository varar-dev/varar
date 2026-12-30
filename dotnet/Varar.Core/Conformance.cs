using System.Collections.Immutable;

namespace Varar.Core;

/// <summary>
/// Projects pipeline output to the shared conformance wire shapes (serialized by
/// <see cref="CanonicalJson"/>). Port of the projections in <c>conformance.ts</c>. This file grows
/// one projection per artifact as the pipeline lands; T3 covers <c>doc.json</c>.
/// </summary>
public static class Conformance
{
    /// <summary>
    /// Projects a <see cref="Registry"/> to the <c>registry.json</c> shape: each step's expression
    /// plus its parameter-type names (in source order, from the compiled expression), and the
    /// custom parameter types as <c>{name, regexp}</c>. Port of <c>toRegistryArtifact</c>.
    /// </summary>
    public static Value ToRegistryArtifact(Registry registry)
    {
        var entries = new List<KeyValuePair<string, Value>>
        {
            new("steps", Value.List(registry.Steps.Select(step => Map(
                ("expression", Value.Of(step.Expression)),
                ("parameterTypeNames", Value.List(step.Compiled.ParameterTypes.Select(p => Value.Of(p.Name)))))))),
            new("parameterTypes", Value.List(registry.CustomParameterTypes.Select(custom => Map(
                ("name", Value.Of(custom.Name)),
                ("regexp", Value.Of(custom.Regexp)))))),
        };

        // The media types a comparator is registered for (ADR 0023), sorted. Absent when the
        // bundle registers none.
        if (!registry.Comparators.IsEmpty)
        {
            entries.Add(new("comparators", Value.List(registry.Comparators
                .Select(c => c.MediaType)
                .Order(StringComparer.Ordinal)
                .Select(Value.Of))));
        }

        return Value.Map(entries);
    }

    /// <summary>
    /// Projects an <see cref="ExecutionPlan"/> to the <c>plan.json</c> shape: per example the name,
    /// scope, span, expected outcome, and steps; each step's text/spans/expression, its args as the
    /// raw source slice of each param span plus its type name, and any attached table/doc string.
    /// Port of <c>toPlanArtifact</c>.
    /// </summary>
    public static Value ToPlanArtifact(ExecutionPlan plan) => Map(
        ("examples", Value.List(plan.Examples.Select(ex => PlannedExampleValue(ex, plan.Doc.Source)))),
        ("diagnostics", Value.List(plan.Diagnostics.Select(d => Map(
            ("code", Value.Of(d.Code.ToWire())),
            ("severity", Value.Of(d.Severity.ToWire())),
            ("span", SpanValue(d.Span)))))));

    /// <summary>
    /// Runs the plan and projects the recorded events to the <c>trace.json</c> shape: per example the
    /// name/outcome and per-step ordinal/text/expression/context-key/outcome, with a structured
    /// failure artifact on failure. Built inline (as TS's <c>runConformance</c> does).
    /// </summary>
    public static Value ToTraceArtifact(ExecutionPlan plan, Func<string, Value> createContext) =>
        ToTraceArtifact(plan, ExampleContexts.Of(createContext));

    /// <summary>
    /// <see cref="ToTraceArtifact(ExecutionPlan, Func{string, Value})"/> with states that are
    /// released when each example ends (ADR 0021): an example whose release raised errors gains
    /// <c>releaseFailures</c>, one <c>{kind: thrown, line, message}</c> per error, on the example's
    /// first line. Unlike a step's <c>thrown</c>, the message IS pinned: it is how the trace tells
    /// which release failed.
    /// </summary>
    public static Value ToTraceArtifact(
        ExecutionPlan plan,
        ExampleContexts contexts,
        Func<string, string>? resolveImage = null)
    {
        var traceExamples = plan.Examples.Select(ex =>
        {
            var observations = new List<StepObservation>();
            var failure = Execute.RunExample(plan, ex, contexts, observations, resolveImage);
            var outcome = failure is null ? "pass" : "fail";

            var steps = ex.Steps.Select((step, i) =>
            {
                var matches = observations.Where(o => o.Ordinal == i + 1).ToList();
                var observed = matches.FirstOrDefault(m => m.Outcome == "fail")
                    ?? (matches.Count > 0 ? matches[^1] : null);
                var stepOutcome = observed?.Outcome ?? "skipped";

                var entries = new List<KeyValuePair<string, Value>>
                {
                    new("exampleName", Value.Of(ex.Name)),
                    new("ordinal", Value.Of(i + 1)),
                    new("stepText", Value.Of(step.Text)),
                    new("matchedExpression", Value.Of(step.StepDef.Expression)),
                    new("contextKey", Map(
                        ("exampleName", Value.Of(ex.Name)),
                        ("stepFile", Value.Of(FileStem(step.StepDef.ExpressionSourceFile))))),
                    new("outcome", Value.Of(stepOutcome)),
                };
                if (stepOutcome == "fail")
                {
                    entries.Add(new("failure", ToFailureArtifact(observed?.Error, step.MatchSpan)));
                }

                return Value.Map(entries);
            });

            var entries = new List<KeyValuePair<string, Value>>
            {
                new("name", Value.Of(ex.Name)),
                new("outcome", Value.Of(outcome)),
                new("steps", Value.List(steps)),
            };
            var released = Releases.Read(failure);
            if (!released.IsEmpty)
            {
                // The example's first line in this oath, as the run result has it: a step a
                // reference block spliced in has its line in another document.
                var firstStep = ex.Steps.FirstOrDefault(s => s.DocPath is null)
                    ?? (ex.Steps.Length > 0 ? ex.Steps[0] : null);
                var firstLine = firstStep?.MatchSpan.StartLine ?? 0;
                entries.Add(new("releaseFailures", Value.List(released.Select(e => Map(
                    ("kind", Value.Of("thrown")),
                    ("line", Value.Of(firstLine)),
                    ("message", Value.Of(e.Message)))))));
            }

            return Value.Map(entries);
        });

        return Map(("examples", Value.List(traceExamples)));
    }

    private static Value ToFailureArtifact(Exception? error, Span matchSpan)
    {
        var entries = new List<KeyValuePair<string, Value>>
        {
            new("line", Value.Of(matchSpan.StartLine)),
            new("anchor", SpanValue(FailureAnchor.Anchor(error, matchSpan))),
        };
        switch (error)
        {
            case CellMismatchError cm:
                entries.Add(new("kind", Value.Of("cell-mismatch")));
                entries.Add(new("message", Value.Of(cm.Message)));
                entries.Add(new("cells", Value.List(cm.Cells.Select(FailureCellValue))));
                break;
            case ComparatorError ce:
                entries.Add(new("kind", Value.Of("comparator")));
                entries.Add(new("message", Value.Of(ce.Message)));
                break;
            case ReturnShapeError rs:
                entries.Add(new("kind", Value.Of("return-shape")));
                entries.Add(new("message", Value.Of(rs.Message)));
                break;
            case UnexpectedPassError up:
                entries.Add(new("kind", Value.Of("unexpected-pass")));
                entries.Add(new("message", Value.Of(up.Message)));
                break;
            default:
                entries.Add(new("kind", Value.Of("thrown")));
                break;
        }

        return Value.Map(entries);
    }

    // A mismatched cell, with what the run result adds for an image (ADR 0023): the media type when
    // the actual side is a file, and how the two sides differ.
    private static Value FailureCellValue(CellMismatch cell)
    {
        var entries = new List<KeyValuePair<string, Value>>
        {
            new("label", Value.Of(cell.Label)),
            new("expected", Value.Of(cell.Expected.Text)),
            new("actual", Value.Of(cell.Actual.Text)),
            new("span", SpanValue(cell.Span)),
        };
        var wire = Failures.CellFailureOf(cell);
        if (wire.Replacement is not null)
        {
            entries.Add(new("replacement", Value.Of(wire.Replacement)));
        }

        if (wire.MediaType is not null)
        {
            entries.Add(new("mediaType", Value.Of(wire.MediaType)));
        }

        if (wire.Difference is { } difference)
        {
            var parts = new List<KeyValuePair<string, Value>> { new("summary", Value.Of(difference.Summary)) };
            if (difference.Path is not null)
            {
                parts.Add(new("path", Value.Of(difference.Path)));
            }

            if (difference.MediaType is not null)
            {
                parts.Add(new("mediaType", Value.Of(difference.MediaType)));
            }

            entries.Add(new("difference", Value.Map(parts)));
        }

        return Value.Map(entries);
    }

    // The planned image without its comparator, which is a function.
    private static Value PlannedImageValue(PlannedImage image)
    {
        var entries = new List<KeyValuePair<string, Value>>
        {
            new("target", Value.Of(image.Target)),
            new("alt", Value.Of(image.Alt)),
            new("span", SpanValue(image.Span)),
        };
        if (image.Path is not null)
        {
            entries.Add(new("path", Value.Of(image.Path)));
        }

        if (image.MediaType is not null)
        {
            entries.Add(new("mediaType", Value.Of(image.MediaType)));
        }

        if (image.Title is not null)
        {
            entries.Add(new("title", Value.Of(image.Title)));
        }

        return Value.Map(entries);
    }

    private static Value ImageValue(Image image)
    {
        var entries = new List<KeyValuePair<string, Value>>
        {
            new("kind", Value.Of(image.Kind)),
            new("span", SpanValue(image.Span)),
            new("alt", Value.Of(image.Alt)),
            new("target", Value.Of(image.Target)),
            new("targetSpan", SpanValue(image.TargetSpan)),
        };
        if (image.Title is not null)
        {
            entries.Add(new("title", Value.Of(image.Title)));
        }

        return Value.Map(entries);
    }

    // A step-def file's stem — the cross-port stepFile (numerals.steps.cs → numerals.steps).
    private static string FileStem(string path) => Path.GetFileNameWithoutExtension(path);

    private static Value PlannedExampleValue(PlannedExample ex, string source)
    {
        var entries = new List<KeyValuePair<string, Value>>
        {
            new("name", Value.Of(ex.Name)),
            new("key", Value.Of(ex.Key)),
            new("scopeStack", Value.List(ex.ScopeStack.Select(Value.Of))),
            new("span", SpanValue(ex.Span)),
            new("tags", Value.List(ex.Tags.Select(Value.Of))),
            new("expectedOutcome", Value.Of(ex.ExpectedFail ? "fail" : "pass")),
        };
        if (ex.ExpectedErrorMessage is not null)
        {
            entries.Add(new("expectedErrorMessage", Value.Of(ex.ExpectedErrorMessage)));
        }

        entries.Add(new("steps", Value.List(ex.Steps.Select(step => PlannedStepValue(step, source)))));
        return Value.Map(entries);
    }

    private static Value PlannedStepValue(PlannedStep step, string source)
    {
        var typeNames = step.StepDef.Compiled.ParameterTypes.Select(p => p.Name).ToArray();
        var entries = new List<KeyValuePair<string, Value>>
        {
            new("text", Value.Of(step.Text)),
            new("matchSpan", SpanValue(step.MatchSpan)),
            new("paramSpans", List(step.ParamSpans, SpanValue)),
            new("matchedExpression", Value.Of(step.StepDef.Expression)),
            new("args", Value.List(step.ParamTexts.Select((text, i) => Map(
                ("value", Value.Of(text)),
                ("parameterType", i < typeNames.Length ? Value.Of(typeNames[i]) : Value.Null))))),
        };

        // Present only on a step a reference block spliced in from another oath (ADR 0016): the
        // document its spans belong to.
        if (step.DocPath is not null)
        {
            entries.Add(new("docPath", Value.Of(step.DocPath)));
        }

        if (step.DataTable is not null)
        {
            entries.Add(new("dataTable", BlockValue(step.DataTable)));
        }

        if (step.DocString is not null)
        {
            entries.Add(new("docString", Map(
                ("content", Value.Of(step.DocString.Content)),
                ("contentType", Value.Of(step.DocString.ContentType)),
                ("span", SpanValue(step.DocString.Span)))));
        }

        if (step.Image is not null)
        {
            entries.Add(new("image", PlannedImageValue(step.Image)));
        }

        return Value.Map(entries);
    }

    /// <summary>Projects a <see cref="Doc"/> to the <c>doc.json</c> shape (<c>source</c> is dropped).</summary>
    public static Value ToDocArtifact(Doc doc) => Map(
        ("path", Value.Of(doc.Path)),
        ("examples", List(doc.Examples, ExampleValue)),
        ("orphanAttachments", List(doc.OrphanAttachments, BlockValue)),
        ("headings", List(doc.Headings, h => BlockValue(h))),

        // The tag comments and what each tags (ADR 0020). Pinned so a port that parses comments
        // but attaches tags differently goes red.
        ("tagComments", List(doc.TagComments, TagCommentValue)));

    private static Value TagCommentValue(TagComment comment)
    {
        var entries = new List<KeyValuePair<string, Value>>
        {
            new("tags", Value.List(comment.Tags.Select(Value.Of))),
            new("span", SpanValue(comment.Span)),
            new("target", Value.Of(comment.Target)),
        };
        if (comment.Example is { } example)
        {
            entries.Add(new("example", Value.Of(example)));
        }

        return Value.Map(entries);
    }

    private static Value ExampleValue(Example example) => Map(
        ("scopeStack", Value.List(example.ScopeStack.Select(Value.Of))),
        ("span", SpanValue(example.Span)),
        ("precededByDelimiter", Value.Of(example.PrecededByDelimiter)),
        ("body", List(example.Body, BlockValue)),
        ("tags", Value.List(example.Tags.Select(Value.Of))));

    private static Value BlockValue(Block block) => block switch
    {
        Heading h => Map(
            ("kind", Value.Of(h.Kind)),
            ("level", Value.Of(h.Level)),
            ("text", Value.Of(h.Text)),
            ("span", SpanValue(h.Span))),
        Paragraph p => Map(
            ("kind", Value.Of(p.Kind)),
            ("text", Value.Of(p.Text)),
            ("span", SpanValue(p.Span)),
            ("segmentMap", List(p.SegmentMap, SegmentValue))),
        ListItem li => Map(
            ("kind", Value.Of(li.Kind)),
            ("ordered", Value.Of(li.Ordered)),
            ("text", Value.Of(li.Text)),
            ("span", SpanValue(li.Span)),
            ("segmentMap", List(li.SegmentMap, SegmentValue)),
            ("markerSpan", SpanValue(li.MarkerSpan))),
        Blockquote bq => Map(
            ("kind", Value.Of(bq.Kind)),
            ("text", Value.Of(bq.Text)),
            ("span", SpanValue(bq.Span)),
            ("segmentMap", List(bq.SegmentMap, SegmentValue))),
        Table t => Map(
            ("kind", Value.Of(t.Kind)),
            ("span", SpanValue(t.Span)),
            ("header", RowValue(t.Header)),
            ("rows", List(t.Rows, RowValue))),
        Fence f => Map(
            ("kind", Value.Of(f.Kind)),
            ("info", Value.Of(f.Info)),
            ("body", Value.Of(f.Body)),
            ("bodySpan", SpanValue(f.BodySpan)),
            ("span", SpanValue(f.Span))),
        Image image => ImageValue(image),
        ThematicBreak tb => Map(
            ("kind", Value.Of(tb.Kind)),
            ("span", SpanValue(tb.Span))),
        _ => throw new InvalidOperationException($"unknown block kind: {block.Kind}"),
    };

    private static Value RowValue(Row row) => Map(
        ("cells", Value.List(row.Cells.Select(Value.Of))),
        ("cellSpans", List(row.CellSpans, SpanValue)),
        ("span", SpanValue(row.Span)));

    private static Value SegmentValue(SegmentOffset segment) => Map(
        ("textOffset", Value.Of(segment.TextOffset)),
        ("sourceOffset", Value.Of(segment.SourceOffset)));

    private static Value SpanValue(Span span) => Map(
        ("startOffset", Value.Of(span.StartOffset)),
        ("endOffset", Value.Of(span.EndOffset)),
        ("startLine", Value.Of(span.StartLine)),
        ("startCol", Value.Of(span.StartCol)),
        ("endLine", Value.Of(span.EndLine)),
        ("endCol", Value.Of(span.EndCol)));

    private static Value List<T>(ImmutableArray<T> items, Func<T, Value> project) =>
        Value.List(items.Select(project));

    private static Value Map(params (string Key, Value Value)[] entries) =>
        Value.Map(entries.Select(e => new KeyValuePair<string, Value>(e.Key, e.Value)));
}
