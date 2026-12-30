using System.Collections.Immutable;

namespace Varar.Core;

/// <summary>
/// Converts a caught step exception into the structured <see cref="ExampleFailure"/> payload —
/// port of <c>failure.ts</c> / <c>Failure.java</c> / <c>failure.rs</c>. Shared by every producer so
/// failures are byte-identical across ports.
/// </summary>
/// <remarks>
/// Where TypeScript scrapes an injected <c>&lt;path&gt;:line:col</c> stack frame for the failing
/// line, this port reads it off the anchor the executor attached (as Ruby and Rust do): a .NET
/// stack trace has no synthetic frame to scrape, and the anchor already carries the line such a
/// frame would have named.
/// </remarks>
public static class Failures
{
    /// <summary>A caught step exception → the <c>ExampleResult.failure</c> payload.</summary>
    /// <param name="error">The caught step exception.</param>
    /// <param name="oathPath">The oath's path — unused here, kept for cross-port signature parity.</param>
    /// <param name="fallbackLine">Used when the exception carries no anchor, i.e. it never passed
    /// through a step.</param>
    public static ExampleFailure ToFailure(Exception error, string oathPath, int fallbackLine)
    {
        _ = oathPath;
        var anchor = FailureAnchor.Attached(error);

        ImmutableArray<CellFailure>? cells = null;
        if (error is CellMismatchError mismatch)
        {
            var failing = mismatch.Cells.Select(CellFailureOf).ToImmutableArray();
            if (failing.Length > 0)
            {
                cells = failing;
            }
        }

        return new ExampleFailure(
            Line: anchor?.StartLine ?? fallbackLine,
            Message: error.Message,
            Stack: error.StackTrace ?? error.Message,
            Cells: cells,
            Anchor: anchor is null ? null : new AnchorRange(anchor.StartOffset, anchor.EndOffset),
            // The failing step may have been spliced in from another oath (ADR 0016); every offset
            // above is then relative to THAT document.
            DocPath: FailureAnchor.AttachedDocPath(error));
    }

    /// <summary>
    /// One mismatched cell as the run result has it. When the actual side is a file (ADR 0023),
    /// <c>Actual</c> is its path and <c>MediaType</c> what it is; <c>Difference</c> is how the two
    /// sides differ.
    /// </summary>
    public static CellFailure CellFailureOf(CellMismatch cell) => new(
        cell.Span.StartOffset,
        cell.Span.EndOffset,
        cell.Actual.Text,
        cell.ActualFile?.MediaType,
        cell.Difference is null
            ? null
            : new CellDifference(cell.Difference.Summary, cell.Difference.File?.Path, cell.Difference.File?.MediaType),
        cell.Replacement);

    /// <summary>
    /// The files a failure produced (ADR 0023): each mismatched image's actual side, and the
    /// picture of its difference when there is one. The shell writes them, relative to the project.
    /// </summary>
    public static ImmutableArray<FileContent> ProducedFiles(Exception? error)
    {
        if (error is not CellMismatchError mismatch)
        {
            return [];
        }

        var files = ImmutableArray.CreateBuilder<FileContent>();
        foreach (var cell in mismatch.Cells)
        {
            if (cell.ActualFile is { } actual)
            {
                files.Add(actual);
            }

            if (cell.Difference?.File is { } difference)
            {
                files.Add(difference);
            }
        }

        return files.ToImmutable();
    }

    /// <summary>
    /// What an example that failed reports in its run result: <c>Failure</c> for what failed in its
    /// steps, <c>ReleaseFailures</c> for what failed while releasing its state (ADR 0021). An
    /// example whose steps passed and whose release threw has only <c>ReleaseFailures</c>. A
    /// release error has no step, so its line is the example's first line.
    /// </summary>
    public static (ExampleFailure? Failure, ImmutableArray<ExampleFailure> ReleaseFailures) ToExampleFailures(
        Exception error,
        string oathPath,
        int firstLine)
    {
        var released = Releases.Read(error)
            .Select(e => new ExampleFailure(firstLine, e.Message, e.StackTrace ?? e.Message))
            .ToImmutableArray();
        return (error is ReleaseError ? null : ToFailure(error, oathPath, firstLine), released);
    }
}
