using System.Collections.Immutable;

namespace Varar.Core;

/// <summary>
/// One mismatched CELL as a source-offset range plus the runtime value. <c>From</c>/<c>To</c> are
/// absolute UTF-16 source offsets; <c>To</c> is exclusive.
/// </summary>
/// <param name="Replacement">The exact text to put between <c>From</c> and <c>To</c> for the cell
/// to pass (ADR 0024). Null when the producer cannot say it in the oath's notation, and for a
/// file, which is accepted by copying it; then absent from the file.</param>
/// <param name="MediaType">Set when the actual side is a file (ADR 0023): <c>Actual</c> is then its
/// path, relative to the directory the oath path is relative to. Null otherwise, and then absent
/// from the file.</param>
/// <param name="Difference">How the two sides differ. Null when the cell does not say, and then
/// absent from the file.</param>
public sealed record CellFailure(
    int From,
    int To,
    string Actual,
    string? MediaType = null,
    CellDifference? Difference = null,
    string? Replacement = null);

/// <summary>
/// How a cell's two sides differ: in words, and optionally as a file (a picture of the difference
/// between two images), named by its path and media type.
/// </summary>
public sealed record CellDifference(string Summary, string? Path = null, string? MediaType = null);

/// <summary>
/// Where a failure points in the source: an offset range, <c>To</c> exclusive. The failing step's
/// match span, or the first mismatched cell's span (the <see cref="FailureAnchor"/> rule) — what
/// lets a renderer underline the step that failed rather than the whole line it sits on.
/// </summary>
public sealed record AnchorRange(int From, int To);

/// <summary>An example's run outcome.</summary>
public enum ExampleStatus
{
    Passed,
    Failed,

    /// <summary>
    /// The run picked a group the example is not in (ADR 0020): it did not run, and has neither a
    /// failure nor release failures.
    /// </summary>
    Skipped,
}

/// <summary>
/// The failure payload of a failed <see cref="ExampleResult"/>. <c>Cells</c> and <c>Anchor</c> are
/// <c>null</c> when they do not apply, and serialize as absent (not null) so a reader that predates
/// them still parses the file. <c>Stack</c> is deliberately runtime-shaped — no consumer parses it.
/// </summary>
/// <param name="DocPath">
/// The document <c>Line</c>, <c>Cells</c> and <c>Anchor</c> are offsets INTO. Null — the
/// overwhelming majority — means the oath itself. Set only when the failing step was spliced in
/// from another oath by a reference block (ADR 0016): its spans belong to that document, and a
/// renderer that placed them in this one would underline whatever text sat at those offsets.
/// </param>
public sealed record ExampleFailure(
    int Line,
    string Message,
    string Stack,
    ImmutableArray<CellFailure>? Cells = null,
    AnchorRange? Anchor = null,
    string? DocPath = null);

/// <summary>
/// An oath other than this one that contributed steps to the run, with its source hash as run
/// (ADR 0016).
/// </summary>
public sealed record ReferencedDocument(string Path, string SourceHash);

/// <summary>
/// The run result for one BDD example. <c>Lines</c> are the 1-based source lines of its steps (the
/// editor's line-wash anchors). <c>Status</c> is <see cref="ExampleStatus.Failed"/> when the
/// example has a <c>Failure</c> or any <c>ReleaseFailures</c>.
/// </summary>
/// <param name="Failure">What failed in the example's steps. Null when they passed — also when only
/// releasing the state failed.</param>
/// <param name="ReleaseFailures">Errors raised while releasing the example's state (ADR 0021),
/// reported in addition to <c>Failure</c>, never instead of it. A release error has no step, so its
/// <c>Line</c> is the example's first line and it has no cells, anchor or doc path. Empty (or
/// default) when there were none, and then absent from the file.</param>
public sealed record ExampleResult(
    string Name,
    ExampleStatus Status,
    ImmutableArray<int> Lines,
    ExampleFailure? Failure = null,
    ImmutableArray<ExampleFailure> ReleaseFailures = default);

/// <summary>
/// The persisted run result for one oath file: <c>.varar/&lt;oathPath&gt;.json</c> IS a serialized
/// <see cref="OathResults"/> (ADR 0014). <c>OathPath</c> uses POSIX separators and is relative to
/// the workspace root; <c>SourceHash</c> is <see cref="Hash.HashSource"/> over the oath as it was
/// run, so a reader can tell whether the offsets still apply to the buffer in front of it.
/// </summary>
/// <param name="Documents">
/// Every OTHER document this run's steps came from — the oaths a reference block pulled steps in
/// from (ADR 0016), with their hashes as run. Empty when no step was spliced in.
/// </param>
/// <param name="Group">
/// The group the run picked with <c>VARAR_GROUP</c> (ADR 0020), whose results are written under
/// <c>.varar/&lt;group&gt;/</c>. Null when the run ran every example, and then absent from the file.
/// </param>
public sealed record OathResults(
    int Version,
    string OathPath,
    string SourceHash,
    ImmutableArray<ExampleResult> Examples,
    ImmutableArray<ReferencedDocument> Documents = default,
    string? Group = null)
{
    /// <summary>The wire-format version this port writes (3: ADR 0020/0021).</summary>
    public const int CurrentVersion = 3;
}
