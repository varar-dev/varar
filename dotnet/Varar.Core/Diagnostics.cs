using System.Collections.Immutable;

namespace Varar.Core;

public enum Severity
{
    Error,
    Warning,
}

public enum DiagnosticCode
{
    AmbiguousMatch,
    ErrorFenceWithoutStep,
    Drift,

    /// <summary>
    /// Reference blocks (ADR 0016): a link that resolves to no oath, to a section with no steps,
    /// to a chain that reaches itself, or to an anchor that two headings share.
    /// </summary>
    ReferenceNotFound,
    ReferenceEmpty,
    ReferenceCycle,
    AmbiguousAnchor,

    /// <summary>Tag comments (ADR 0020): one that tags nothing, or merges into the open example.</summary>
    TagAttachesToNothing,
    TagMergesIntoExample,

    /// <summary>An oath that plans no example (#220).</summary>
    OathWithoutExamples,

    /// <summary>An example in which every step is a stimulus (#220). Its level is configurable.</summary>
    ExampleWithoutSensor,
}

/// <summary>
/// How loudly a configurable diagnostic is reported: not at all, as a warning (authoring tools show
/// it, a run ignores it), or as an error (a run fails on it, as on any plan error).
/// </summary>
public enum DiagnosticLevel
{
    Off,
    Warn,
    Error,
}

/// <summary>A diagnostic on the shared rail. Port of <c>diagnostics.ts</c>.</summary>
public sealed record Diagnostic(Severity Severity, DiagnosticCode Code, string Message, Span Span);

public sealed record Candidate(string Expression, string SourceFile, int SourceLine);

public static class Diagnostics
{
    public static string ToWire(this Severity severity) => severity switch
    {
        Severity.Error => "error",
        Severity.Warning => "warning",
        _ => throw new ArgumentOutOfRangeException(nameof(severity), severity, null),
    };

    public static string ToWire(this DiagnosticCode code) => code switch
    {
        DiagnosticCode.AmbiguousMatch => "ambiguous-match",
        DiagnosticCode.ErrorFenceWithoutStep => "error-fence-without-step",
        DiagnosticCode.Drift => "drift",
        DiagnosticCode.ReferenceNotFound => "reference-not-found",
        DiagnosticCode.ReferenceEmpty => "reference-empty",
        DiagnosticCode.ReferenceCycle => "reference-cycle",
        DiagnosticCode.AmbiguousAnchor => "ambiguous-anchor",
        DiagnosticCode.TagAttachesToNothing => "tag-attaches-to-nothing",
        DiagnosticCode.TagMergesIntoExample => "tag-merges-into-example",
        DiagnosticCode.OathWithoutExamples => "oath-without-examples",
        DiagnosticCode.ExampleWithoutSensor => "example-without-sensor",
        _ => throw new ArgumentOutOfRangeException(nameof(code), code, null),
    };

    public static string ToWire(this DiagnosticLevel level) => level switch
    {
        DiagnosticLevel.Off => "off",
        DiagnosticLevel.Warn => "warn",
        DiagnosticLevel.Error => "error",
        _ => throw new ArgumentOutOfRangeException(nameof(level), level, null),
    };

    /// <summary>
    /// The codes <c>diagnostics</c> in varar.config.json may name, and the level each has when left
    /// out. The one place a default level is written down.
    /// </summary>
    public static readonly ImmutableDictionary<DiagnosticCode, DiagnosticLevel> DefaultLevels =
        ImmutableDictionary<DiagnosticCode, DiagnosticLevel>.Empty
            .Add(DiagnosticCode.ExampleWithoutSensor, DiagnosticLevel.Warn);

    /// <summary>No level configured: every configurable diagnostic at its default.</summary>
    public static readonly ImmutableDictionary<DiagnosticCode, DiagnosticLevel> NoLevels =
        ImmutableDictionary<DiagnosticCode, DiagnosticLevel>.Empty;

    /// <summary>
    /// The level of a configurable diagnostic: what <paramref name="levels"/> (varar.config.json's
    /// <c>diagnostics</c>, sparse) says, else the code's default.
    /// </summary>
    public static DiagnosticLevel LevelOf(
        ImmutableDictionary<DiagnosticCode, DiagnosticLevel>? levels, DiagnosticCode code) =>
        levels is not null && levels.TryGetValue(code, out var level) ? level : DefaultLevels[code];

    /// <summary>
    /// Reads one entry of a <c>diagnostics</c> object: a configurable code and its level, as
    /// written. Null when the code is not configurable or the level is not one of the three.
    /// </summary>
    public static (DiagnosticCode Code, DiagnosticLevel Level)? LevelFromWire(string code, string level)
    {
        foreach (var known in DefaultLevels.Keys)
        {
            if (known.ToWire() != code)
            {
                continue;
            }

            foreach (var candidate in Enum.GetValues<DiagnosticLevel>())
            {
                if (candidate.ToWire() == level)
                {
                    return (known, candidate);
                }
            }
        }

        return null;
    }

    public static Diagnostic AmbiguousMatch(string text, Span span, ImmutableArray<Candidate> candidates)
    {
        var lines = string.Join("\n", candidates.Select(c => $"  '{c.Expression}'    at {c.SourceFile}:{c.SourceLine}"));
        return new Diagnostic(
            Severity.Error,
            DiagnosticCode.AmbiguousMatch,
            $"Ambiguous step: \"{text}\"\nMatched by:\n{lines}",
            span);
    }

    public static Diagnostic DriftDetected(string name, Span span) => new(
        Severity.Error,
        DiagnosticCode.Drift,
        $"This paragraph was an example and no longer matches any step (drift): \"{name}\".\n" +
        "Fix the step so it matches again, or accept it as prose (run in update mode).",
        span);

    /// <summary>
    /// An oath that plans no example (#220). A file the <c>docs</c> globs match is declared an oath,
    /// so one in which nothing runs is a mistake: an oath written ahead of its steps, or a document
    /// that is not an oath at all. Not reported when a reference runs the oath's paragraphs
    /// elsewhere, or when another error already explains why nothing was planned.
    /// </summary>
    public static Diagnostic OathWithoutExamples(Span span) => new(
        Severity.Error,
        DiagnosticCode.OathWithoutExamples,
        "This oath has no example: no sentence in it matches a step. Write the steps, or leave the " +
        "file out of the `docs` globs in varar.config.json.",
        span);

    /// <summary>
    /// An example in which every step is a stimulus (#220). It checks nothing but that its steps
    /// don't throw; usually the sentence that states the outcome matches no step, so it is prose and
    /// the example passes while asserting less than it says. A warning or an error, as
    /// varar.config.json's <c>diagnostics</c> says (a warning when it says nothing).
    /// </summary>
    public static Diagnostic ExampleWithoutSensor(Span span, Severity severity) => new(
        severity,
        DiagnosticCode.ExampleWithoutSensor,
        "This example has no sensor, so it checks nothing but that its steps don't throw. Write a " +
        "sensor for the outcome it describes.",
        span);

    /// <summary>
    /// A tag comment (ADR 0020) whose next block is not a heading or a paragraph that belongs to an
    /// example: it tags nothing. An error, because a selection by tag would quietly shrink by the
    /// examples its author meant to tag.
    /// </summary>
    public static Diagnostic TagAttachesToNothing(Span span) => new(
        Severity.Error,
        DiagnosticCode.TagAttachesToNothing,
        "This tag comment tags nothing: put it directly above a heading, or above a paragraph that is an example.",
        span);

    /// <summary>
    /// A tag comment above a paragraph that joins the example already open — a comment is not a
    /// delimiter, so the two paragraphs are one example. The tags still apply to that whole
    /// example; the author most likely forgot a <c>---</c>.
    /// </summary>
    public static Diagnostic TagMergesIntoExample(Span span) => new(
        Severity.Warning,
        DiagnosticCode.TagMergesIntoExample,
        "This tag comment is above a paragraph that continues the example before it, so it tags that " +
        "whole example. Add a `---` or a heading above the comment to start a new example.",
        span);

    /// <summary>
    /// A tag comment above a heading whose section, subsections included, holds no example. It
    /// tags nothing just as one above prose does, and gets the same code: the section was declared
    /// to hold examples and none of its paragraphs runs (#220).
    /// </summary>
    public static Diagnostic TagCoversNoExample(Span span) => new(
        Severity.Error,
        DiagnosticCode.TagAttachesToNothing,
        "This tag comment tags nothing: there is no example in what it covers.",
        span);

    public static Diagnostic ErrorFenceWithoutStep(Span span) => new(
        Severity.Error,
        DiagnosticCode.ErrorFenceWithoutStep,
        "This `error` fence marks the example as expected-to-fail, but the example has no step to run.",
        span);

    /// <summary>
    /// A reference block (ADR 0016) points at an oath the workspace does not hold. Never prose: a
    /// link-only block that resolves to nothing has no other reading, so it fails the run rather
    /// than degrading silently.
    /// </summary>
    public static Diagnostic ReferenceNotFound(string text, string path, Span span) => new(
        Severity.Error,
        DiagnosticCode.ReferenceNotFound,
        $"Reference to \"{text}\" points at \"{path}\", which is not an oath in this workspace.\n" +
        "Check the path, and that the file is matched by the `docs` globs in varar.config.json.",
        span);

    /// <summary>
    /// The referenced document exists but the section contributes no steps — a mistyped anchor, or
    /// a section that is pure prose.
    /// </summary>
    public static Diagnostic ReferenceEmpty(string text, string path, string slug, Span span) => new(
        Severity.Error,
        DiagnosticCode.ReferenceEmpty,
        $"Reference to \"{text}\" resolves to \"{(slug.Length == 0 ? path : $"{path}#{slug}")}\", " +
        "which contributes no steps.\nCheck the heading the anchor names, and that its section " +
        "contains a matching paragraph.",
        span);

    /// <summary>
    /// References nest to any depth, so a chain that reaches a section already on it is reported
    /// rather than recursed into.
    /// </summary>
    public static Diagnostic ReferenceCycle(IEnumerable<string> chain, Span span) => new(
        Severity.Error,
        DiagnosticCode.ReferenceCycle,
        $"Reference cycle: {string.Join(" \u2192 ", chain)}.",
        span);

    /// <summary>
    /// The anchor names more than one heading in the target document (two headings that slug
    /// identically). An error rather than a guess: GitHub would disambiguate the second with a
    /// numeric suffix, but a reference that could mean either section means neither.
    /// </summary>
    public static Diagnostic AmbiguousAnchor(
        string text,
        string path,
        string slug,
        IEnumerable<int> headingLines,
        Span span)
    {
        var lines = headingLines.ToList();
        return new Diagnostic(
            Severity.Error,
            DiagnosticCode.AmbiguousAnchor,
            $"Reference to \"{text}\" is ambiguous: \"{path}\" has {lines.Count} headings with the " +
            $"anchor \"#{slug}\" (lines {string.Join(", ", lines)}).\n" +
            "Rename the headings so each has an anchor of its own.",
            span);
    }
}
