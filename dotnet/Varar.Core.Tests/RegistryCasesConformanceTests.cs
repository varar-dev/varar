using System.IO;
using System.Linq;
using Varar.Core;
using Xunit;

namespace Varar.Core.Tests;

/// <summary>
/// The registry corpus gate: each <c>conformance/registry/cases/*.json</c> is built with the pure
/// <see cref="Registry.Build"/> — its parameter types (identity parse) then its steps (a handler
/// that does nothing). A case with a <c>null</c> error must build; any other must fail with
/// exactly that message. The wording is a cross-port contract, so it is compared whole.
/// </summary>
public class RegistryCasesConformanceTests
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
    public void RegistryCaseBuildsOrFailsWithTheExactMessage(string caseName)
    {
        var json = JsonValue.Parse(File.ReadAllText(Path.Combine(CasesDir(), caseName)));

        var parameterTypes = ((VList)json["parameterTypes"]).Items.Select(p => new ParameterTypeInput(
            p["name"].AsString(),
            p["regexp"].AsString(),
            SourceFile: p["sourceFile"].AsString(),
            SourceLine: (int)p["sourceLine"].AsInt()));
        var steps = ((VList)json["steps"]).Items.Select(s => new StepInput(
            s["expression"].AsString(),
            s["sourceFile"].AsString(),
            (int)s["sourceLine"].AsInt(),
            (_, _) => null,
            s["kind"].AsString() == "sensor" ? StepKind.Sensor : StepKind.Stimulus));

        // Absent in the cases that are not about comparators (ADR 0023).
        var comparators = json is VMap map && map.Entries.TryGetValue("comparators", out var listed)
            ? ((VList)listed).Items.Select(c => new ComparatorRegistration(
                c["mediaType"].AsString(),
                (_, _) => null,
                c["sourceFile"].AsString(),
                (int)c["sourceLine"].AsInt()))
            : [];

        var failure = Record.Exception(() => Registry.Build(parameterTypes, steps, [], comparators));

        if (json["error"] is VString expected)
        {
            Assert.NotNull(failure);
            Assert.Equal(expected.Str, failure.Message);
        }
        else
        {
            Assert.Null(failure);
        }
    }

    /// <summary>An empty or missing corpus must fail, not pass having checked nothing.</summary>
    [Fact]
    public void TheCorpusIsNotEmpty() => Assert.NotEmpty(CaseFiles());

    private static string[] CaseFiles() =>
        [.. Directory.EnumerateFiles(CasesDir(), "*.json").OrderBy(f => f, System.StringComparer.Ordinal)];

    private static string CasesDir()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "conformance", "registry", "cases")))
        {
            dir = dir.Parent;
        }

        return dir is not null
            ? Path.Combine(dir.FullName, "conformance", "registry", "cases")
            : throw new DirectoryNotFoundException("could not locate conformance/registry/cases");
    }
}
