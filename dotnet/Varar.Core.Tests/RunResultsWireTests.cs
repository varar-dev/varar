using System.Collections.Immutable;
using System.IO;
using Varar.Core;
using Xunit;

namespace Varar.Core.Tests;

/// <summary>
/// The cross-port wire format of <c>.varar/&lt;oathPath&gt;.json</c> (ADR 0014). Every port builds
/// this same value; the parsed result must match — see
/// <c>conformance/run-results/README.md</c> for what that pins, and why the bundle goldens don't
/// cover it.
/// </summary>
public class RunResultsWireTests
{
    private static string ExpectedPath()
    {
        var dir = new DirectoryInfo(Directory.GetCurrentDirectory());
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "conformance")))
        {
            dir = dir.Parent;
        }

        Assert.NotNull(dir);
        return Path.Combine(dir!.FullName, "conformance", "run-results", "expected.json");
    }

    private static OathResults Results() => new(
        OathResults.CurrentVersion,
        "varar/library.md",
        "fnv1a:1622dfca",
        [
            new ExampleResult(
                "Maya borrowed *Emma*, due back on June 1, 2026",
                ExampleStatus.Passed,
                [3, 4]),
            new ExampleResult(
                "Ben borrowed *Dune* for £2.50 & kept it",
                ExampleStatus.Failed,
                [13, 14],
                new ExampleFailure(
                    14,
                    "expected £2.50 but was £3.00\nand the library <refused>",
                    "<stack>",
                    ImmutableArray.Create(new CellFailure(71, 77, "£3.00", Replacement: "£3.00")),
                    new AnchorRange(60, 90))),
            new ExampleResult(
                "Noor borrowed *Kindred*",
                ExampleStatus.Failed,
                [8, 9],
                new ExampleFailure(9, "expected the library to refuse", "<stack>")),

            // A failure inside a section this oath referenced (ADR 0016): every offset is into
            // varar/shared/loans.md, named by DocPath and hashed in Documents. Lines holds only
            // this oath's own lines.
            new ExampleResult(
                "An overdue loan blocks a new one",
                ExampleStatus.Failed,
                [20],
                new ExampleFailure(
                    6,
                    "expected 3 but was 2",
                    "<stack>",
                    ImmutableArray.Create(new CellFailure(41, 42, "2")),
                    new AnchorRange(41, 42),
                    "varar/shared/loans.md")),

            // Every step passed, but releasing the state failed (ADR 0021): failed with no
            // Failure, only ReleaseFailures. A release error has no step, so its line is the
            // example's first line and it has no offsets.
            new ExampleResult(
                "Kai borrowed *Beloved*",
                ExampleStatus.Failed,
                [24, 25],
                ReleaseFailures: [new ExampleFailure(24, "the server did not stop", "<stack>")]),

            // A step failed AND release failed: the step's failure stays Failure, and the release
            // errors are reported beside it, never instead of it.
            new ExampleResult(
                "Ida borrowed *Middlemarch*",
                ExampleStatus.Failed,
                [28],
                new ExampleFailure(28, "expected the library to agree", "<stack>"),
                [
                    new ExampleFailure(28, "the page did not close", "<stack>"),
                    new ExampleFailure(28, "the server did not stop", "<stack>"),
                ]),

            // Not in the group the run picked (ADR 0020): it did not run, so it has no failure.
            new ExampleResult("Lea borrowed *Persuasion*", ExampleStatus.Skipped, [31, 32]),

            // An image that differs (ADR 0023): the cell's actual side is a file the run produced,
            // and so is the picture of the difference.
            new ExampleResult(
                "The reading room looks like this",
                ExampleStatus.Failed,
                [35, 37],
                new ExampleFailure(
                    35,
                    "image: expected varar/images/reading-room.png but was " +
                    ".varar/artifacts/varar/library.md/37-actual.png (128 of 4480 pixels differ)",
                    "<stack>",
                    ImmutableArray.Create(new CellFailure(
                        120,
                        162,
                        ".varar/artifacts/varar/library.md/37-actual.png",
                        "image/png",
                        new CellDifference(
                            "128 of 4480 pixels differ",
                            ".varar/artifacts/varar/library.md/37-difference.png",
                            "image/png"))),
                    new AnchorRange(120, 162))),

            // A difference in words alone.
            new ExampleResult(
                "The floor plan looks like this",
                ExampleStatus.Failed,
                [41, 43],
                new ExampleFailure(
                    41,
                    "image: expected varar/images/floor-plan.svg but was " +
                    ".varar/artifacts/varar/library.md/43-actual.svg (the files differ)",
                    "<stack>",
                    ImmutableArray.Create(new CellFailure(
                        200,
                        240,
                        ".varar/artifacts/varar/library.md/43-actual.svg",
                        "image/svg+xml",
                        new CellDifference("the files differ"))),
                    new AnchorRange(200, 240))),
        ],
        [new ReferencedDocument("varar/shared/loans.md", "fnv1a:2f0e1d3c")],
        "browser");

    [Fact]
    public void TheWireFormatMatchesTheCrossPortFixture()
    {
        // By CONTENT: the file has to SAY the same thing in every port — field names, the
        // shapes, and an optional member absent rather than null.
        var written = ResultJson.ToWireJson(Results());
        Assert.Equal(JsonValue.Parse(File.ReadAllText(ExpectedPath())), JsonValue.Parse(written));
    }
}
