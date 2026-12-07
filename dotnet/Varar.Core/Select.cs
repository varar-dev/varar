using System.Collections.Immutable;

namespace Varar.Core;

// Selectors (ADR 0020): what a group is made of. Each is a pure function from the project's
// planned examples to a subset of them. The shell does the reading — the config, the selection
// file's text, the oath paths a glob matches, VARAR_GROUP — and passes the results in.
// Port of select.ts.

/// <summary>
/// An example as a selector sees it: the oath it is in (project-relative, forward slashes — the
/// same spelling <c>varar.lock</c> uses), its key, its tags.
/// </summary>
public interface ISelectableExample
{
    string OathPath { get; }

    string Key { get; }

    ImmutableArray<string> Tags { get; }
}

/// <summary>The plain <see cref="ISelectableExample"/>.</summary>
public sealed record SelectableExample(string OathPath, string Key, ImmutableArray<string> Tags) : ISelectableExample;

/// <summary>A selector with everything outside the core already read.</summary>
public abstract record ResolvedSelector
{
    private ResolvedSelector()
    {
    }

    /// <summary>The oath paths a <c>glob</c> selector's include/exclude globs match, resolved the way <c>docs</c> is.</summary>
    public sealed record Glob(ImmutableArray<string> OathPaths) : ResolvedSelector;

    /// <summary>A <c>file</c> selector: the selection file's path (for messages) and its text.</summary>
    public sealed record File(string Path, string Text) : ResolvedSelector;

    /// <summary>A <c>tag</c> selector: the tag names, any one of which selects an example.</summary>
    public sealed record Tag(ImmutableArray<string> Tags) : ResolvedSelector;
}

/// <summary>
/// A selection file line that selects nothing (ADR 0020 §3): the selection must never shrink
/// quietly, so the group fails instead. One error carries every such line, one per message line,
/// in file order.
/// </summary>
public sealed class SelectionError(string message) : Exception(message);

/// <summary>The pure selectors of ADR 0020.</summary>
public static class Select
{
    /// <summary>The examples <paramref name="selector"/> picks, in the order given.</summary>
    public static ImmutableArray<E> Examples<E>(ResolvedSelector selector, IReadOnlyList<E> examples)
        where E : ISelectableExample
    {
        switch (selector)
        {
            case ResolvedSelector.Glob glob:
                {
                    var paths = glob.OathPaths.ToHashSet(StringComparer.Ordinal);
                    return [.. examples.Where(ex => paths.Contains(ex.OathPath))];
                }

            case ResolvedSelector.Tag tag:
                {
                    var tags = tag.Tags.ToHashSet(StringComparer.Ordinal);
                    return [.. examples.Where(ex => ex.Tags.Any(tags.Contains))];
                }

            case ResolvedSelector.File file:
                return ByFile(file.Path, file.Text, examples);

            default:
                throw new ArgumentOutOfRangeException(nameof(selector), selector, "unknown selector");
        }
    }

    // A selection file has the lines of varar.lock (ADR 0017), without its header: path<TAB>key
    // selects that example, a path alone the whole oath. Blank lines and # lines are ignored;
    // order and duplicates don't matter.
    private static ImmutableArray<E> ByFile<E>(string file, string text, IReadOnlyList<E> examples)
        where E : ISelectableExample
    {
        var wholeOaths = new HashSet<string>(StringComparer.Ordinal);
        var keys = new HashSet<(string Path, string Key)>();
        var errors = new List<string>();
        var lines = text.Split('\n');
        for (var i = 0; i < lines.Length; i++)
        {
            var line = lines[i].EndsWith('\r') ? lines[i][..^1] : lines[i];
            if (line.Trim().Length == 0 || line.StartsWith('#'))
            {
                continue;
            }

            var where = $"{file}:{i + 1}";
            var tab = line.IndexOf('\t');
            if (tab == -1)
            {
                if (!examples.Any(ex => ex.OathPath == line))
                {
                    errors.Add($"{where}: no example is in {line}");
                }

                wholeOaths.Add(line);
                continue;
            }

            var path = line[..tab];
            var key = line[(tab + 1)..];
            if (!examples.Any(ex => ex.OathPath == path && ex.Key == key))
            {
                errors.Add($"{where}: no example in {path} has the key \"{key}\"");
            }

            keys.Add((path, key));
        }

        if (errors.Count > 0)
        {
            throw new SelectionError(string.Join("\n", errors));
        }

        return [.. examples.Where(ex => wholeOaths.Contains(ex.OathPath) || keys.Contains((ex.OathPath, ex.Key)))];
    }
}
