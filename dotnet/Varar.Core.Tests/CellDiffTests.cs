using System.Collections.Immutable;
using Varar.Core;
using Xunit;

namespace Varar.Core.Tests;

// Port of the #114 cases in cell-diff.test.ts: a returned record checks only the columns it has.
public class CellDiffTests
{
    private static readonly Span S = new(0, 0, 1, 1, 1, 1);

    private static readonly ImmutableArray<RowCheck> Checks =
    [
        new RowCheck("dice", "3, 3, 3, 4, 4", S),
        new RowCheck("score", "9", S),
    ];

    private static Row RowOf(params string[] cells) => new([.. cells], [.. cells.Select(_ => S)], S);

    private static readonly Table BeforeAfter =
        new(S, RowOf("before", "after"), [RowOf("var", "VAR"), RowOf("bdd", "BDD")]);

    private static Value Rec(params (string Key, string Value)[] entries) =>
        Value.Map(entries.Select(e => new KeyValuePair<string, Value>(e.Key, Value.Of(e.Value))));

    [Fact]
    public void RowChecksOnlyTheReturnedColumns()
    {
        Assert.Empty(CellDiffs.CompareRow(Value.Map([new("score", Value.Of(9))]), Checks));
        var diffs = CellDiffs.CompareRow(Value.Map([new("score", Value.Of(6))]), Checks);
        Assert.Equal([("score", "9", "6")], diffs.Select(d => (d.Label, d.Expected.Text, d.Actual.Text)));
    }

    [Fact]
    public void RowKeyThatIsNotAColumnIsAShapeError()
    {
        var e = Assert.Throws<ReturnShapeError>(() =>
            CellDiffs.CompareRow(Value.Map([new("score", Value.Of("9")), new("nope", Value.Of(1))]), Checks));
        Assert.Equal("unknown column \"nope\"", e.Message);
    }

    [Fact]
    public void RowWithNoColumnOfTheTableIsAShapeError()
    {
        var e = Assert.Throws<ReturnShapeError>(() => CellDiffs.CompareRow(Value.Map([]), Checks));
        Assert.Equal("returned no column of the table", e.Message);
    }

    [Fact]
    public void TableRecordChecksOnlyTheColumnsItReturns()
    {
        var diffs = CellDiffs.CompareTable(Value.List([Rec(("after", "VAR")), Rec(("after", "BDX"))]), BeforeAfter);
        // Only the cell that differs is answered.
        Assert.Equal(
            [("after", "BDD", "BDX")],
            diffs.Select(d => (d.Label, d.Expected.Text, d.Actual.Text)));
    }

    [Fact]
    public void TableRecordKeyThatIsNotAColumnIsAShapeError()
    {
        var e = Assert.Throws<ReturnShapeError>(() => CellDiffs.CompareTable(
            Value.List([Rec(("after", "VAR")), Rec(("before", "bdd"), ("aftr", "BDD"))]), BeforeAfter));
        Assert.Equal("row 1: unknown column \"aftr\"", e.Message);
    }

    [Fact]
    public void TableRecordWithNoColumnIsAShapeError()
    {
        var e = Assert.Throws<ReturnShapeError>(() =>
            CellDiffs.CompareTable(Value.List([Rec(("after", "VAR")), Value.Map([])]), BeforeAfter));
        Assert.Equal("row 1: returned no column of the table", e.Message);
    }

    [Fact]
    public void TableArrayRowsStillReproduceEveryColumn()
    {
        Assert.Throws<ReturnShapeError>(() => CellDiffs.CompareTable(
            Value.List([Value.List([Value.Of("var")]), Value.List([Value.Of("bdd")])]), BeforeAfter));
    }
}
