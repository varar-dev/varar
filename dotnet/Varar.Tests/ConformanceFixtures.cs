using System.Collections.Immutable;
using Varar.Core;
using Xunit;

namespace Varar.Tests;

/// <summary>
/// Maps each conformance bundle to its C# step fixture (the injected-Registrar <c>Register</c> — or
/// several, for a bundle with more than one step file — and the initial-state factory). Explicit rather than reflective so the bundle→fixture wiring is
/// obvious and deterministic. Used by the registry/plan/trace gates.
/// </summary>
public static class ConformanceFixtures
{
    public static readonly IReadOnlyDictionary<string, Action<Steps>> Register =
        new Dictionary<string, Action<Steps>>(StringComparer.Ordinal)
        {
            ["01-roman-numerals"] = Corpus.B01.NumeralsSteps.Register,
            ["02-context-isolation"] = Corpus.B02.CounterSteps.Register,
            ["03-expected-failure"] = Corpus.B03.DivisionSteps.Register,
            ["04-tables-and-docstrings"] = Corpus.B04.EchoSteps.Register,
            ["05-ambiguous-match"] = Corpus.B05.CukesSteps.Register,
            ["06-doc-string-mismatch"] = Corpus.B06.EchoSteps.Register,
            ["07-row-check-mismatch"] = Corpus.B07.ReportSteps.Register,
            ["08-string-capture"] = Corpus.B08.GreetSteps.Register,
            ["09-expected-message-mismatch"] = Corpus.B09.BoomSteps.Register,
            ["10-error-fence-without-step"] = Corpus.B10.CukesSteps.Register,
            ["11-emoji-offsets"] = Corpus.B11.GreetSteps.Register,
            ["12-combining-marks"] = Corpus.B12.GreetSteps.Register,
            ["13-custom-parameter-type"] = Corpus.B13.AirportsSteps.Register,
            ["14-stateless-steps"] = Corpus.B14.SquaresSteps.Register,
            ["15-custom-parameter-format"] = Corpus.B15.MoneySteps.Register,
            ["16-stimulus-state-replacement"] = Corpus.B16.ReplaceSteps.Register,
            ["17-unexpected-pass"] = Corpus.B17.QuietSteps.Register,
            ["18-multi-table-example"] = Corpus.B18.BasketSteps.Register,
            ["19-emphasis-parameter"] = Corpus.B19.MentionSteps.Register,
            ["20-reference-splice"] = Corpus.B20.LibrarySteps.Register,
            ["25-reference-param-mismatch"] = Corpus.B25.LibrarySteps.Register,
            ["26-partial-table-records"] = Corpus.B26.MatchingSteps.Register,
            ["27-stimulus-returns-nothing"] = Corpus.B27.NothingSteps.Register,
            ["28-stimulus-returns-non-state"] = Corpus.B28.NumberSteps.Register,
            ["21-reference-consumed"] = Corpus.B21.LibrarySteps.Register,
            ["23-reference-only-example"] = Corpus.B23.LibrarySteps.Register,
            ["22-reference-ambiguous-anchor"] = Corpus.B22.LibrarySteps.Register,
            ["24-matching-boundaries"] = Corpus.B24.BoundariesSteps.Register,

            // Two step files, registered in name order as every port loads them: flights USES
            // {airport} and registers first, places DECLARES it.
            ["29-shared-parameter-type"] = InOrder(Corpus.B29.FlightsSteps.Register, Corpus.B29.PlacesSteps.Register),

            // Two step files again, in name order: the garden, then the house.
            ["31-state-release"] = InOrder(Corpus.B31.GardenSteps.Register, Corpus.B31.HouseSteps.Register),
            ["30-float-parameter"] = Corpus.B30.HalvesSteps.Register,
            ["32-tag-comments"] = Corpus.B32.TotalSteps.Register,
            ["33-oath-without-examples"] = Corpus.B33.TotalSteps.Register,
            ["34-tagged-empty-oath"] = Corpus.B34.TotalSteps.Register,
            ["35-soft-line-breaks"] = Corpus.B35.CoachSteps.Register,
            ["36-example-without-sensor"] = Corpus.B36.TotalSteps.Register,
            ["37-image-comparison"] = Corpus.B37.ShapesSteps.Register,
            ["38-comparator-wildcard"] = Corpus.B38.ShapesSteps.Register,
            ["39-replacement"] = Corpus.B39.ReplacementSteps.Register,
        };

    /// <summary>
    /// Bundles whose states come from the step classes' own <c>Steps.State</c> factories, which
    /// take the run context and release through IDisposable (ADR 0021) — the mechanism itself is
    /// what such a bundle pins, so it runs through the same shell the adapter uses.
    /// </summary>
    public static readonly IReadOnlySet<string> StatesFromRegistry = new HashSet<string>(StringComparer.Ordinal)
    {
        "31-state-release",
    };

    /// <summary>
    /// The executor's state ports for a bundle: created and released by the runner's shell, from
    /// the step classes' factories or from the bundle's <see cref="State"/> fixture.
    /// </summary>
    public static ExampleContexts ContextsFor(string bundle, Registry registry)
    {
        if (StatesFromRegistry.Contains(bundle))
        {
            return Runner.StateContexts.Of(registry);
        }

        var state = StateFor(bundle);
        return Runner.StateContexts.Of((file, _) => state(file));
    }

    /// <summary>A bundle with several step files: one registrar folding each into the same builder, in the order given.</summary>
    private static Action<Steps> InOrder(params Action<Steps>[] registrars) =>
        s =>
        {
            foreach (var register in registrars)
            {
                register(s);
            }
        };

    /// <summary>Locate the shared corpus directory by walking up from the test binary.</summary>
    public static string BundlesDir()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "conformance", "bundles")))
        {
            dir = dir.Parent;
        }

        return dir is not null
            ? Path.Combine(dir.FullName, "conformance", "bundles")
            : throw new DirectoryNotFoundException("could not locate conformance/bundles");
    }

    /// <summary>
    /// Theory data for the registry/plan/trace gates: every directory under
    /// <c>conformance/bundles/</c>, enumerated from disk rather than from <see cref="Register"/>.
    /// Driving this off the corpus (not off our own dictionary) is what makes a newly added
    /// bundle fail loudly here instead of being silently ignored, matching the
    /// Java/Kotlin/Rust/Go/TS harnesses.
    /// </summary>
    public static TheoryData<string> Bundles()
    {
        var data = new TheoryData<string>();
        foreach (var dir in Directory.GetDirectories(BundlesDir()).OrderBy(d => d, StringComparer.Ordinal))
        {
            data.Add(Path.GetFileName(dir));
        }

        return data;
    }

    /// <summary>Fold a bundle's fixture into a registry the way the runner's loader does.</summary>
    public static Registry Build(string bundle)
    {
        if (!Register.TryGetValue(bundle, out var register))
        {
            throw new InvalidOperationException($"no C# step fixture registered for bundle {bundle}");
        }

        var s = new Steps();
        register(s);
        return s.ToRegistry();
    }

    public static readonly IReadOnlyDictionary<string, Func<string, Value>> State =
        new Dictionary<string, Func<string, Value>>(StringComparer.Ordinal)
        {
            ["01-roman-numerals"] = One(Corpus.B01.NumeralsSteps.State),
            ["02-context-isolation"] = One(Corpus.B02.CounterSteps.State),
            ["03-expected-failure"] = One(Corpus.B03.DivisionSteps.State),
            ["04-tables-and-docstrings"] = One(Corpus.B04.EchoSteps.State),
            ["05-ambiguous-match"] = One(Corpus.B05.CukesSteps.State),
            ["06-doc-string-mismatch"] = One(Corpus.B06.EchoSteps.State),
            ["07-row-check-mismatch"] = One(Corpus.B07.ReportSteps.State),
            ["08-string-capture"] = One(Corpus.B08.GreetSteps.State),
            ["09-expected-message-mismatch"] = One(Corpus.B09.BoomSteps.State),
            ["10-error-fence-without-step"] = One(Corpus.B10.CukesSteps.State),
            ["11-emoji-offsets"] = One(Corpus.B11.GreetSteps.State),
            ["12-combining-marks"] = One(Corpus.B12.GreetSteps.State),
            ["13-custom-parameter-type"] = One(Corpus.B13.AirportsSteps.State),
            ["14-stateless-steps"] = One(Corpus.B14.SquaresSteps.State),
            ["15-custom-parameter-format"] = One(Corpus.B15.MoneySteps.State),
            ["16-stimulus-state-replacement"] = One(Corpus.B16.ReplaceSteps.State),
            ["17-unexpected-pass"] = One(Corpus.B17.QuietSteps.State),
            ["18-multi-table-example"] = One(Corpus.B18.BasketSteps.State),
            ["19-emphasis-parameter"] = One(Corpus.B19.MentionSteps.State),
            ["20-reference-splice"] = One(Corpus.B20.LibrarySteps.State),
            ["25-reference-param-mismatch"] = One(Corpus.B25.LibrarySteps.State),
            ["26-partial-table-records"] = One(Corpus.B26.MatchingSteps.State),
            ["27-stimulus-returns-nothing"] = One(Corpus.B27.NothingSteps.State),
            ["28-stimulus-returns-non-state"] = One(Corpus.B28.NumberSteps.State),
            ["21-reference-consumed"] = One(Corpus.B21.LibrarySteps.State),
            ["23-reference-only-example"] = One(Corpus.B23.LibrarySteps.State),
            ["22-reference-ambiguous-anchor"] = One(Corpus.B22.LibrarySteps.State),
            ["24-matching-boundaries"] = One(Corpus.B24.BoundariesSteps.State),

            // Each step file has its OWN state, as in the TypeScript fixtures.
            ["29-shared-parameter-type"] = ByStepFile(
                ("flights.steps", Corpus.B29.FlightsSteps.State),
                ("places.steps", Corpus.B29.PlacesSteps.State)),
            ["30-float-parameter"] = One(Corpus.B30.HalvesSteps.State),
            ["32-tag-comments"] = One(Corpus.B32.TotalSteps.State),
            ["33-oath-without-examples"] = One(Corpus.B33.TotalSteps.State),
            ["34-tagged-empty-oath"] = One(Corpus.B34.TotalSteps.State),
            ["35-soft-line-breaks"] = One(Corpus.B35.CoachSteps.State),
            ["36-example-without-sensor"] = One(Corpus.B36.TotalSteps.State),
            ["37-image-comparison"] = One(Corpus.B37.ShapesSteps.State),
            ["38-comparator-wildcard"] = One(Corpus.B38.ShapesSteps.State),
            ["39-replacement"] = One(Corpus.B39.ReplacementSteps.State),
        };

    /// <summary>A single-step-file bundle: its one factory, whichever file asks.</summary>
    private static Func<string, Value> One(Func<Value> factory) => _ => factory();

    /// <summary>
    /// A bundle with several step files: each file's own factory, chosen by the stem of the step
    /// file the executor asks for (its cross-port <c>stepFile</c>). An unknown file fails loudly.
    /// </summary>
    private static Func<string, Value> ByStepFile(params (string Stem, Func<Value> Factory)[] factories) =>
        file =>
        {
            var stem = Path.GetFileNameWithoutExtension(file);
            foreach (var (candidate, factory) in factories)
            {
                if (candidate == stem)
                {
                    return factory();
                }
            }

            throw new InvalidOperationException($"no C# state fixture registered for step file {stem}");
        };

    /// <summary>
    /// The bundle's initial-state factory, taking the step file whose state is wanted, or a loud
    /// failure if none is wired.
    /// </summary>
    public static Func<string, Value> StateFor(string bundle) =>
        State.TryGetValue(bundle, out var factory)
            ? factory
            : throw new InvalidOperationException($"no C# state fixture registered for bundle {bundle}");

    /// <summary>
    /// A bundle is one oath (example.md) plus, for a bundle that exercises reference blocks (ADR
    /// 0016), the other oaths it links to — every other <c>.md</c> in the bundle directory. They
    /// are parsed under their bare file names, so <c>./shared.md</c> resolves the same way in every
    /// port.
    /// </summary>
    public static (Doc Doc, OathWorkspace Workspace) BundleDocs(string bundleDir)
    {
        var docs = Directory.GetFiles(bundleDir, "*.md")
            .OrderBy(p => p, StringComparer.Ordinal)
            .Select(p => Parse.Run(Path.GetFileName(p), File.ReadAllText(p)))
            .ToList();
        return (docs.Single(d => d.Path == "example.md"), Reference_.BuildWorkspace(docs));
    }

    /// <summary>
    /// The bundle's <c>diagnostics.json</c>, when it has one: the level of each configurable
    /// diagnostic, as varar.config.json's <c>diagnostics</c> gives it. No file — no levels, so
    /// every diagnostic is at its default.
    /// </summary>
    public static ImmutableDictionary<DiagnosticCode, DiagnosticLevel> BundleLevels(string bundleDir)
    {
        var levels = Diagnostics.NoLevels;
        var path = Path.Combine(bundleDir, "diagnostics.json");
        if (!File.Exists(path))
        {
            return levels;
        }

        var entries = JsonValue.Parse(File.ReadAllText(path)) is VMap map
            ? map.Entries
            : throw new InvalidDataException($"{path}: must be an object");
        foreach (var (code, level) in entries)
        {
            var parsed = level is VString s ? Diagnostics.LevelFromWire(code, s.Str) : null;
            var (known, value) = parsed
                ?? throw new InvalidDataException($"{path}: \"{code}\" is not a configurable diagnostic and level");
            levels = levels.SetItem(known, value);
        }

        return levels;
    }
}
