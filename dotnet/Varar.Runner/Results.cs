using System.Collections.Immutable;
using Varar.Core;

namespace Varar.Runner;

/// <summary>
/// Persists run results for the language server (ADR 0014) — the shell half of the contract the
/// core builds the payload for. Writes <c>&lt;root&gt;/.varar/&lt;oathPath&gt;.json</c>, which the
/// (language-neutral) LSP reads to turn a failure into an editor diagnostic.
/// </summary>
/// <remarks>
/// Lives in the runner so every adapter in this port feeds the same collector and cannot drift
/// from the TypeScript reporter this is a port of.
/// </remarks>
public sealed class Results(string? group = null)
{
    private readonly Dictionary<string, string> sources = new(StringComparer.Ordinal);
    private readonly Dictionary<string, List<ExampleResult>> examples = new(StringComparer.Ordinal);

    // Per oath: the other documents its steps were spliced in from (ADR 0016), as path → source.
    private readonly Dictionary<string, Dictionary<string, string>> documents =
        new(StringComparer.Ordinal);

    // The files failures produced (ADR 0023): each mismatched image as the sensor returned it, and
    // a picture of the difference.
    private readonly List<FileContent> produced = [];

    /// <summary>
    /// Keeps the files a failure produced, to be written with the results: the run result names
    /// them by path, so they are written beside it.
    /// </summary>
    public void Produce(Exception? error) => produced.AddRange(Failures.ProducedFiles(error));

    /// <summary>
    /// <c>&lt;root&gt;/.varar/&lt;oathPath&gt;.json</c> — the file the LSP watches. A run that picked a
    /// group (ADR 0020) writes under <c>.varar/&lt;group&gt;/</c> instead, so it never overwrites the
    /// full run's result and each level's verdict can be read side by side.
    /// </summary>
    public static string ResultFilePath(string root, string oathPath, string? group = null)
    {
        var file = oathPath.Replace('/', Path.DirectorySeparatorChar) + ".json";
        return group is null
            ? Path.Combine(root, ".varar", file)
            : Path.Combine(root, ".varar", group, file);
    }

    /// <summary>
    /// Writes one oath's results: 2-space indent plus a trailing newline, matching
    /// <c>JSON.stringify(results, null, 2)</c> in the TypeScript port.
    /// </summary>
    public static string Write(string root, OathResults results)
    {
        var out_ = ResultFilePath(root, results.OathPath, results.Group);
        Directory.CreateDirectory(Path.GetDirectoryName(out_)!);
        File.WriteAllText(out_, ResultJson.ToWireJson(results) + "\n");
        return out_;
    }

    /// <summary>
    /// Accumulates one example's outcome; the oath is written once its examples are in.
    /// <paramref name="referencedSources"/> carries the OTHER documents this oath's steps were
    /// spliced in from (ADR 0016), as path → source; their hashes go in the payload so a consumer
    /// can tell a stale failure from a live one.
    /// </summary>
    public void Record(
        string oathPath,
        string source,
        ExampleResult result,
        IReadOnlyDictionary<string, string>? referencedSources = null)
    {
        sources[oathPath] = source;
        if (referencedSources is { Count: > 0 })
        {
            if (!documents.TryGetValue(oathPath, out var docs))
            {
                docs = [];
                documents[oathPath] = docs;
            }

            foreach (var (path, text) in referencedSources)
            {
                docs[path] = text;
            }
        }

        if (!examples.TryGetValue(oathPath, out var recorded))
        {
            recorded = [];
            examples[oathPath] = recorded;
        }

        recorded.Add(result);
    }

    /// <summary>
    /// Writes every oath held, and forgets them. Passing oaths are written too — a stale file
    /// would keep a diagnostic on screen that the run has just cleared.
    /// </summary>
    public void FlushAll(string root)
    {
        foreach (var (oathPath, recorded) in examples.ToList())
        {
            var docs = documents.TryGetValue(oathPath, out var held)
                ? held.OrderBy(d => d.Key, StringComparer.Ordinal)
                    .Select(d => new ReferencedDocument(d.Key, Hash.HashSource(d.Value)))
                    .ToImmutableArray()
                : [];
            Write(
                root,
                new OathResults(
                    OathResults.CurrentVersion,
                    oathPath,
                    Hash.HashSource(sources[oathPath]),
                    [.. recorded],
                    docs,
                    group));
        }

        foreach (var file in produced)
        {
            var out_ = Path.Combine(root, file.Path.Replace('/', Path.DirectorySeparatorChar));
            Directory.CreateDirectory(Path.GetDirectoryName(out_)!);
            File.WriteAllBytes(out_, [.. file.Bytes]);
        }

        produced.Clear();
        examples.Clear();
        documents.Clear();
    }
}
