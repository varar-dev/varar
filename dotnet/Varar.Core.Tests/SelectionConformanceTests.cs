using System.Collections.Immutable;
using System.IO;
using System.Linq;
using Varar.Core;
using Xunit;

namespace Varar.Core.Tests;

/// <summary>
/// The selection corpus gate (ADR 0020): each <c>conformance/selection/cases/*.json</c> runs the
/// pure <see cref="Select.Examples{E}"/>. A case with a <c>null</c> error must select exactly
/// <c>selected</c> (each <c>oathPath&lt;TAB&gt;key</c>, in order); any other must fail with exactly
/// that message.
/// </summary>
public class SelectionConformanceTests
{
    public static TheoryData<string> Cases()
    {
        var data = new TheoryData<string>();
        foreach (var file in CaseFiles())
        {
            data.Add(Path.GetFileName(file));
        }

        return data;
    }

    [Theory]
    [MemberData(nameof(Cases))]
    public void SelectionCaseSelectsOrFailsWithTheExactMessage(string caseName)
    {
        var json = JsonValue.Parse(File.ReadAllText(Path.Combine(CasesDir(), caseName)));

        var examples = ((VList)json["examples"]).Items
            .Select(e => new SelectableExample(
                e["oathPath"].AsString(),
                e["key"].AsString(),
                [.. ((VList)e["tags"]).Items.Select(t => t.AsString())]))
            .ToImmutableArray();
        var selector = ToSelector(json["selector"]);

        ImmutableArray<SelectableExample> selected = [];
        var failure = Record.Exception(() => selected = Select.Examples(selector, examples));

        if (json["error"] is VString expected)
        {
            Assert.IsType<SelectionError>(failure);
            Assert.Equal(expected.Str, failure.Message);
        }
        else
        {
            Assert.Null(failure);
            var expectedSelected = ((VList)json["selected"]).Items.Select(s => s.AsString()).ToList();
            Assert.Equal(expectedSelected, selected.Select(ex => $"{ex.OathPath}\t{ex.Key}").ToList());
        }
    }

    /// <summary>An empty or missing corpus must fail, not pass having checked nothing.</summary>
    [Fact]
    public void TheCorpusIsNotEmpty() => Assert.NotEmpty(CaseFiles());

    private static ResolvedSelector ToSelector(Value s) => s["select"].AsString() switch
    {
        "glob" => new ResolvedSelector.Glob([.. ((VList)s["oathPaths"]).Items.Select(p => p.AsString())]),
        "file" => new ResolvedSelector.File(s["path"].AsString(), s["text"].AsString()),
        "tag" => new ResolvedSelector.Tag([.. ((VList)s["tags"]).Items.Select(t => t.AsString())]),
        var other => throw new InvalidDataException($"unknown selector {other}"),
    };

    private static string[] CaseFiles() =>
        [.. Directory.EnumerateFiles(CasesDir(), "*.json").OrderBy(f => f, System.StringComparer.Ordinal)];

    private static string CasesDir()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "conformance", "selection", "cases")))
        {
            dir = dir.Parent;
        }

        return dir is not null
            ? Path.Combine(dir.FullName, "conformance", "selection", "cases")
            : throw new DirectoryNotFoundException("could not locate conformance/selection/cases");
    }
}
