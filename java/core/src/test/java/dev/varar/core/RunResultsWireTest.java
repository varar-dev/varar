package dev.varar.core;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * The cross-port wire format of {@code .varar/<oathPath>.json} (ADR 0014). Every port builds this
 * same value; the parsed result must match — see
 * {@code conformance/run-results/README.md} for what that pins, and why the bundle goldens don't
 * cover it.
 */
class RunResultsWireTest {

    private static final Path EXPECTED = Path.of("..", "..", "conformance", "run-results", "expected.json");

    private static Result.OathResults results() {
        return new Result.OathResults(
                Result.VERSION,
                "varar/library.md",
                "fnv1a:1622dfca",
                List.of(
                        new Result.ExampleResult(
                                "Maya borrowed *Emma*, due back on June 1, 2026",
                                Result.Status.PASSED,
                                List.of(3, 4),
                                null),
                        new Result.ExampleResult(
                                "Ben borrowed *Dune* for £2.50 & kept it",
                                Result.Status.FAILED,
                                List.of(13, 14),
                                new Result.ExampleFailure(
                                        14,
                                        "expected £2.50 but was £3.00\nand the library <refused>",
                                        "<stack>",
                                        List.of(new Result.CellFailure(71, 77, "£3.00", "£3.00", null, null)),
                                        new Result.AnchorRange(60, 90))),
                        new Result.ExampleResult(
                                "Noor borrowed *Kindred*",
                                Result.Status.FAILED,
                                List.of(8, 9),
                                new Result.ExampleFailure(9, "expected the library to refuse", "<stack>", null)),
                        // A failure inside a section this oath referenced (ADR 0016): every offset
                        // is into varar/shared/loans.md, named by docPath and hashed in documents.
                        // lines holds only this oath's own lines.
                        new Result.ExampleResult(
                                "An overdue loan blocks a new one",
                                Result.Status.FAILED,
                                List.of(20),
                                new Result.ExampleFailure(
                                        6,
                                        "expected 3 but was 2",
                                        "<stack>",
                                        List.of(new Result.CellFailure(41, 42, "2")),
                                        new Result.AnchorRange(41, 42),
                                        "varar/shared/loans.md")),
                        // Releasing the state failed after the steps passed (ADR 0021): no
                        // failure of its own, only releaseFailures, on the example's first line.
                        new Result.ExampleResult(
                                "Kai borrowed *Beloved*",
                                Result.Status.FAILED,
                                List.of(24, 25),
                                null,
                                List.of(new Result.ExampleFailure(24, "the server did not stop", "<stack>", null))),
                        // A failed example whose release failed too: both, never one instead of
                        // the other.
                        new Result.ExampleResult(
                                "Ida borrowed *Middlemarch*",
                                Result.Status.FAILED,
                                List.of(28),
                                new Result.ExampleFailure(28, "expected the library to agree", "<stack>", null),
                                List.of(
                                        new Result.ExampleFailure(28, "the page did not close", "<stack>", null),
                                        new Result.ExampleFailure(28, "the server did not stop", "<stack>", null))),
                        // The run picked a group this example is not in (ADR 0020): skipped,
                        // with neither failure nor releaseFailures.
                        new Result.ExampleResult(
                                "Lea borrowed *Persuasion*", Result.Status.SKIPPED, List.of(31, 32), null),
                        // An image that differs (ADR 0023): the cell's actual side is a file the
                        // run produced, and so is the picture of the difference.
                        new Result.ExampleResult(
                                "The reading room looks like this",
                                Result.Status.FAILED,
                                List.of(35, 37),
                                new Result.ExampleFailure(
                                        35,
                                        "image: expected varar/images/reading-room.png but was"
                                                + " .varar/artifacts/varar/library.md/37-actual.png"
                                                + " (128 of 4480 pixels differ)",
                                        "<stack>",
                                        List.of(new Result.CellFailure(
                                                120,
                                                162,
                                                ".varar/artifacts/varar/library.md/37-actual.png",
                                                "image/png",
                                                new Result.CellDifference(
                                                        "128 of 4480 pixels differ",
                                                        ".varar/artifacts/varar/library.md/37-difference.png",
                                                        "image/png"))),
                                        new Result.AnchorRange(120, 162))),
                        // A difference in words alone.
                        new Result.ExampleResult(
                                "The floor plan looks like this",
                                Result.Status.FAILED,
                                List.of(41, 43),
                                new Result.ExampleFailure(
                                        41,
                                        "image: expected varar/images/floor-plan.svg but was"
                                                + " .varar/artifacts/varar/library.md/43-actual.svg (the files differ)",
                                        "<stack>",
                                        List.of(new Result.CellFailure(
                                                200,
                                                240,
                                                ".varar/artifacts/varar/library.md/43-actual.svg",
                                                "image/svg+xml",
                                                new Result.CellDifference("the files differ", null, null))),
                                        new Result.AnchorRange(200, 240)))),
                List.of(new Result.ReferencedDocument("varar/shared/loans.md", "fnv1a:2f0e1d3c")),
                "browser");
    }

    @Test
    void theWireFormatMatchesTheCrossPortFixture() throws Exception {
        // By CONTENT: the file has to SAY the same thing in every port — field names, the shapes,
        // and an optional member absent rather than null.
        String written = JsonWriter.stringifyInOrder(Result.toWire(results()));
        assertEquals(
                JsonValue.normalize(JsonValue.parse(Files.readString(EXPECTED, StandardCharsets.UTF_8))),
                JsonValue.normalize(JsonValue.parse(written)));
    }
}
