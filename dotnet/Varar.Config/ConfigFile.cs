using System.Collections.Immutable;
using System.Text.Json;
using System.Text.RegularExpressions;
using Varar.Core;

namespace Varar.Config;

/// <summary>Thrown on a malformed <c>varar.config.json</c>. The message starts with the config path.</summary>
public sealed class ConfigException : Exception
{
    public ConfigException(string message)
        : base(message)
    {
    }
}

/// <summary>Oath-doc discovery globs. Both are plain globs (no <c>!</c> prefix).</summary>
public sealed record Globs(ImmutableArray<string> Include, ImmutableArray<string> Exclude);

/// <summary>
/// The parsed, unresolved shape of <c>varar.config.json</c> — pure data, shared byte-for-byte with
/// every port's reader. Port of <c>config-types.ts</c>.
/// </summary>
/// <param name="Diagnostics">
/// The level of each configurable diagnostic, by code. Sparse: a code the config does not name is
/// absent, and the planner gives it its default.
/// </param>
public sealed record ParsedConfig(
    Globs Docs,
    ImmutableArray<string> Steps,
    ImmutableDictionary<string, string> Snippets,
    ImmutableDictionary<string, Selector> Groups,
    ImmutableDictionary<DiagnosticCode, DiagnosticLevel> Diagnostics);

/// <summary>A group's selector, as declared (ADR 0020).</summary>
public abstract record Selector
{
    private Selector()
    {
    }

    /// <summary>The selector's kind: <c>glob</c>, <c>file</c> or <c>tag</c>.</summary>
    public abstract string Kind { get; }

    /// <summary><c>glob</c>: the <c>docs</c> shape, over oath paths.</summary>
    public sealed record Glob(ImmutableArray<string> Include, ImmutableArray<string> Exclude) : Selector
    {
        public override string Kind => "glob";
    }

    /// <summary><c>file</c>: names a selection file.</summary>
    public sealed record File(string Path) : Selector
    {
        public override string Kind => "file";
    }

    /// <summary><c>tag</c>: tag names, any one of which selects an example.</summary>
    public sealed record Tag(ImmutableArray<string> Tags) : Selector
    {
        public override string Kind => "tag";
    }
}

/// <summary>
/// Strict, fail-loud reader of <c>varar.config.json</c>. Port of <c>config.ts</c>: no defaults for
/// docs/steps (a repo declares both), unknown keys and wrong types are errors, missing file → empty.
/// </summary>
public static class ConfigFile
{
    private static readonly HashSet<string> KnownKeys =
        new(StringComparer.Ordinal) { "$schema", "docs", "steps", "snippets", "groups", "diagnostics" };

    private static readonly HashSet<string> KnownDocsKeys =
        new(StringComparer.Ordinal) { "include", "exclude" };

    public static readonly ParsedConfig Empty = new(
        new Globs([], []),
        [],
        ImmutableDictionary<string, string>.Empty,
        ImmutableDictionary<string, Selector>.Empty,
        Varar.Core.Diagnostics.NoLevels);

    // A group name and a tag name share one spelling (ADR 0020).
    private static readonly Regex NameRe = new(@"^[a-z0-9][a-z0-9-]*\z", RegexOptions.CultureInvariant);

    private static readonly ImmutableDictionary<string, ImmutableArray<string>> SelectorKeys =
        new Dictionary<string, ImmutableArray<string>>(StringComparer.Ordinal)
        {
            ["glob"] = ["select", "include", "exclude"],
            ["file"] = ["select", "path"],
            ["tag"] = ["select", "tags"],
        }.ToImmutableDictionary(StringComparer.Ordinal);

    /// <summary>Parses config text (no filesystem). Fails loudly with the path prefixed.</summary>
    public static ParsedConfig Parse(string jsonText, string sourcePath)
    {
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(jsonText);
        }
        catch (JsonException e)
        {
            throw new ConfigException($"{sourcePath}: invalid JSON: {e.Message}");
        }

        using (doc)
        {
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
            {
                throw new ConfigException($"{sourcePath}: top level must be an object");
            }

            foreach (var prop in root.EnumerateObject())
            {
                if (!KnownKeys.Contains(prop.Name))
                {
                    throw new ConfigException(
                        $"{sourcePath}: unknown key \"{prop.Name}\" (known keys: docs, steps, snippets, groups, diagnostics)");
                }
            }

            var docs = Empty.Docs;
            if (root.TryGetProperty("docs", out var docsEl) && docsEl.ValueKind != JsonValueKind.Null)
            {
                if (docsEl.ValueKind != JsonValueKind.Object)
                {
                    throw new ConfigException($"{sourcePath}: \"docs\" must be an object");
                }

                foreach (var prop in docsEl.EnumerateObject())
                {
                    if (!KnownDocsKeys.Contains(prop.Name))
                    {
                        throw new ConfigException($"{sourcePath}: unknown key \"docs.{prop.Name}\" (known: include, exclude)");
                    }
                }

                docs = new Globs(
                    StringArray(docsEl, "include", "docs.include", sourcePath),
                    StringArray(docsEl, "exclude", "docs.exclude", sourcePath));
            }

            var snippets = ImmutableDictionary<string, string>.Empty;
            if (root.TryGetProperty("snippets", out var snippetsEl) && snippetsEl.ValueKind != JsonValueKind.Null)
            {
                if (snippetsEl.ValueKind != JsonValueKind.Object ||
                    snippetsEl.EnumerateObject().Any(x => x.Value.ValueKind != JsonValueKind.String))
                {
                    throw new ConfigException($"{sourcePath}: \"snippets\" must be an object of strings");
                }

                var builder = ImmutableDictionary.CreateBuilder<string, string>();
                foreach (var entry in snippetsEl.EnumerateObject())
                {
                    builder[entry.Name] = entry.Value.GetString()!;
                }

                snippets = builder.ToImmutable();
            }

            return new ParsedConfig(
                docs,
                StringArray(root, "steps", "steps", sourcePath),
                snippets,
                ParseGroups(root, sourcePath),
                ParseDiagnostics(root, sourcePath));
        }
    }

    /// <summary>Reads <c>varar.config.json</c> from <paramref name="cwd"/>, or the empty config if absent.</summary>
    public static ParsedConfig Load(string cwd)
    {
        var path = Path.Combine(cwd, "varar.config.json");
        return File.Exists(path) ? Parse(File.ReadAllText(path), path) : Empty;
    }

    /// <summary>Projects the parsed config to the shared conformance wire shape.</summary>
    public static Value ToArtifact(ParsedConfig config) => Value.Map([
        new("docs", Value.Map([
            new("include", Value.List(config.Docs.Include.Select(Value.Of))),
            new("exclude", Value.List(config.Docs.Exclude.Select(Value.Of))),
        ])),
        new("steps", Value.List(config.Steps.Select(Value.Of))),
        new("snippets", Value.Map(config.Snippets.Select(kv => new KeyValuePair<string, Value>(kv.Key, Value.Of(kv.Value))))),
        new("groups", Value.Map(config.Groups.Select(kv => new KeyValuePair<string, Value>(kv.Key, SelectorArtifact(kv.Value))))),
        new("diagnostics", Value.Map(config.Diagnostics.Select(
            kv => new KeyValuePair<string, Value>(kv.Key.ToWire(), Value.Of(kv.Value.ToWire()))))),
    ]);

    private static Value SelectorArtifact(Selector selector) => selector switch
    {
        Selector.Glob g => Value.Map([
            new("select", Value.Of("glob")),
            new("include", Value.List(g.Include.Select(Value.Of))),
            new("exclude", Value.List(g.Exclude.Select(Value.Of))),
        ]),
        Selector.File f => Value.Map([new("select", Value.Of("file")), new("path", Value.Of(f.Path))]),
        Selector.Tag t => Value.Map([new("select", Value.Of("tag")), new("tags", Value.List(t.Tags.Select(Value.Of)))]),
        _ => throw new ArgumentOutOfRangeException(nameof(selector)),
    };

    private static ImmutableDictionary<string, Selector> ParseGroups(JsonElement root, string sourcePath)
    {
        if (!root.TryGetProperty("groups", out var groupsEl) || groupsEl.ValueKind == JsonValueKind.Null)
        {
            return ImmutableDictionary<string, Selector>.Empty;
        }

        if (groupsEl.ValueKind != JsonValueKind.Object)
        {
            throw new ConfigException($"{sourcePath}: \"groups\" must be an object");
        }

        var groups = ImmutableDictionary.CreateBuilder<string, Selector>(StringComparer.Ordinal);
        foreach (var group in groupsEl.EnumerateObject())
        {
            var name = group.Name;
            var where = $"groups.{name}";
            if (!NameRe.IsMatch(name))
            {
                throw new ConfigException(
                    $"{sourcePath}: group name \"{name}\" must be lower-case letters, digits and hyphens, not starting with a hyphen");
            }

            var raw = group.Value;
            if (raw.ValueKind != JsonValueKind.Object)
            {
                throw new ConfigException($"{sourcePath}: \"{where}\" must be an object");
            }

            var select = raw.TryGetProperty("select", out var selectEl) && selectEl.ValueKind == JsonValueKind.String
                ? selectEl.GetString()!
                : null;
            if (select is null || !SelectorKeys.TryGetValue(select, out var known))
            {
                throw new ConfigException($"{sourcePath}: \"{where}.select\" must be one of glob, file, tag");
            }

            foreach (var prop in raw.EnumerateObject())
            {
                if (!known.Contains(prop.Name))
                {
                    throw new ConfigException(
                        $"{sourcePath}: unknown key \"{where}.{prop.Name}\" (known for {select}: {string.Join(", ", known.Skip(1))})");
                }
            }

            groups[name] = select switch
            {
                "glob" => ParseGlob(raw, where, sourcePath),
                "file" => ParseFile(raw, where, sourcePath),
                _ => ParseTag(raw, where, sourcePath),
            };
        }

        return groups.ToImmutable();
    }

    // `diagnostics` maps a configurable diagnostic's code to its level. A code that is not
    // configurable, or a level that is not one of the three, fails: a typo here would otherwise
    // leave the default in force unnoticed.
    private static ImmutableDictionary<DiagnosticCode, DiagnosticLevel> ParseDiagnostics(
        JsonElement root, string sourcePath)
    {
        var levels = Varar.Core.Diagnostics.NoLevels;
        if (!root.TryGetProperty("diagnostics", out var diagnosticsEl) || diagnosticsEl.ValueKind == JsonValueKind.Null)
        {
            return levels;
        }

        if (diagnosticsEl.ValueKind != JsonValueKind.Object)
        {
            throw new ConfigException($"{sourcePath}: \"diagnostics\" must be an object");
        }

        var known = Varar.Core.Diagnostics.DefaultLevels.Keys.Select(code => code.ToWire()).ToList();
        foreach (var entry in diagnosticsEl.EnumerateObject())
        {
            if (!known.Contains(entry.Name))
            {
                throw new ConfigException(
                    $"{sourcePath}: unknown key \"diagnostics.{entry.Name}\" (known: {string.Join(", ", known)})");
            }

            var parsed = entry.Value.ValueKind == JsonValueKind.String
                ? Varar.Core.Diagnostics.LevelFromWire(entry.Name, entry.Value.GetString()!)
                : null;
            if (parsed is not { } level)
            {
                throw new ConfigException(
                    $"{sourcePath}: \"diagnostics.{entry.Name}\" must be one of off, warn, error");
            }

            levels = levels.SetItem(level.Code, level.Level);
        }

        return levels;
    }

    private static Selector ParseGlob(JsonElement raw, string where, string sourcePath)
    {
        if (!raw.TryGetProperty("include", out var include) || include.ValueKind == JsonValueKind.Null)
        {
            throw new ConfigException($"{sourcePath}: \"{where}.include\" is required");
        }

        return new Selector.Glob(
            StringArray(raw, "include", $"{where}.include", sourcePath),
            StringArray(raw, "exclude", $"{where}.exclude", sourcePath));
    }

    private static Selector ParseFile(JsonElement raw, string where, string sourcePath)
    {
        if (!raw.TryGetProperty("path", out var path) || path.ValueKind != JsonValueKind.String ||
            path.GetString()!.Length == 0)
        {
            throw new ConfigException($"{sourcePath}: \"{where}.path\" must be a non-empty string");
        }

        return new Selector.File(path.GetString()!);
    }

    private static Selector ParseTag(JsonElement raw, string where, string sourcePath)
    {
        if (!raw.TryGetProperty("tags", out var tagsEl) || tagsEl.ValueKind == JsonValueKind.Null)
        {
            throw new ConfigException($"{sourcePath}: \"{where}.tags\" is required");
        }

        var tags = StringArray(raw, "tags", $"{where}.tags", sourcePath);
        foreach (var tag in tags)
        {
            if (!NameRe.IsMatch(tag))
            {
                throw new ConfigException(
                    $"{sourcePath}: tag \"{tag}\" in \"{where}.tags\" must be lower-case letters, digits and hyphens, not starting with a hyphen");
            }
        }

        return new Selector.Tag(tags);
    }

    private static ImmutableArray<string> StringArray(JsonElement parent, string key, string label, string sourcePath)
    {
        if (!parent.TryGetProperty(key, out var value) || value.ValueKind == JsonValueKind.Null)
        {
            return [];
        }

        if (value.ValueKind != JsonValueKind.Array ||
            value.EnumerateArray().Any(v => v.ValueKind != JsonValueKind.String))
        {
            throw new ConfigException($"{sourcePath}: \"{label}\" must be an array of strings");
        }

        return [.. value.EnumerateArray().Select(v => v.GetString()!)];
    }
}
