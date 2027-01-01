using System.Linq;
using Varar.Core;
using Xunit;

namespace Varar.Core.Tests;

/// <summary>Port of the table cases of <c>scanner.test.ts</c>.</summary>
public class ScannerTableTests
{
    private static string[] Kinds(string source) =>
        Scanner.Scan(source).Select(b => b.GetType().Name).ToArray();

    private static string[][] RowsOf(Table table) =>
        table.Rows.Select(r => r.Cells.ToArray()).ToArray();

    // GFM makes the outer pipes optional; a row without them is still a row (#250).
    [Fact]
    public void Table_rows_may_omit_the_leading_and_trailing_pipe()
    {
        const string source = "| year | days |\n|------|------|\n| 2023 | 365  |\n| 2024 | 366\n"
            + "2025 | 365 |\n1900 | 999\n  | 2000 | 366  |";
        var table = Assert.IsType<Table>(Assert.Single(Scanner.Scan(source)));
        Assert.Equal(
            [["2023", "365"], ["2024", "366"], ["2025", "365"], ["1900", "999"], ["2000", "366"]],
            RowsOf(table));
    }

    [Theory]
    [InlineData("year | days\n--- | ---\n2023 | 365")]
    [InlineData("| year | days\n|---|---\n| 2023 | 365")]
    [InlineData("year | days |\n---|---|\n2023 | 365 |")]
    [InlineData("  | year | days |\n  |---|---|\n  | 2023 | 365 |")]
    public void Header_and_delimiter_rows_may_omit_their_outer_pipes(string source)
    {
        var table = Assert.IsType<Table>(Assert.Single(Scanner.Scan(source)));
        Assert.Equal(["year", "days"], table.Header.Cells.ToArray());
        Assert.Equal([["2023", "365"]], RowsOf(table));
    }

    [Theory]
    [InlineData("some text\n---")]
    [InlineData("a | b\n---")]
    [InlineData("a | b | c\n--- | ---")]
    [InlineData("- a | b\n--- | ---")]
    public void Text_above_dashes_that_are_no_matching_delimiter_row_is_not_a_table(string source) =>
        Assert.DoesNotContain("Table", Kinds(source));

    [Fact]
    public void A_table_without_outer_pipes_ends_the_paragraph_above_it() =>
        Assert.Equal(["Paragraph", "Table"], Kinds("these years:\nyear | days\n--- | ---\n2023 | 365"));

    // ADR 0012: a paragraph hugging a table is a table row, per GFM.
    [Fact]
    public void A_line_directly_under_a_table_is_a_row()
    {
        const string source = "| n |\n|---|\n| 7 |\nThen it works.\n\nAfter.";
        Assert.Equal(["Table", "Paragraph"], Kinds(source));
        Assert.Equal([["7"], ["Then it works."]], RowsOf((Table)Scanner.Scan(source)[0]));
    }

    [Theory]
    [InlineData("# h")]
    [InlineData("- item")]
    [InlineData("1. item")]
    [InlineData("> quote")]
    [InlineData("```")]
    [InlineData("---")]
    [InlineData("<!-- @tag -->")]
    public void Another_block_ends_the_table_without_a_blank_line(string next)
    {
        var blocks = Scanner.Scan("| n |\n|---|\n| 7 |\n" + next);
        Assert.Equal(2, blocks.Length);
        Assert.Single(Assert.IsType<Table>(blocks[0]).Rows);
    }

    [Theory]
    [InlineData("hello world", new[] { "hello world" })]
    [InlineData("| only one", new[] { "only one" })]
    [InlineData("  🎉 | bb |  ", new[] { "🎉", "bb" })]
    [InlineData("|| a ||", new[] { "", "a", "" })]
    [InlineData("|", new[] { "" })]
    public void A_row_loses_at_most_one_pipe_at_each_end(string source, string[] expected)
    {
        var (cells, spans) = TableCells.ParseRowCells(source, 0, source);
        Assert.Equal(expected, cells.ToArray());
        Assert.Equal(expected, spans.Select(s => source[s.StartOffset..s.EndOffset]).ToArray());
    }
}
