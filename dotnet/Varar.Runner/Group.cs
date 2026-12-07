using System.Collections.Immutable;
using Varar.Config;
using Varar.Core;

namespace Varar.Runner;

/// <summary>
/// A group a run cannot use (ADR 0020): one the config does not declare, or one whose selection
/// file is missing. The run fails before any example runs — never falling back to running
/// everything, or nothing.
/// </summary>
public sealed class GroupException(string message) : Exception(message);

/// <summary>
/// The shell half of ADR 0020: which group this run picked, and its selector with everything
/// outside the core already read. The core's <see cref="Select.Examples{E}"/> does the picking.
/// Port of the runner <c>group</c> module.
/// </summary>
public static class Group
{
    /// <summary>
    /// The group <c>VARAR_GROUP</c> names, or null when it is unset or empty — then every example
    /// runs.
    /// </summary>
    public static string? FromEnv(Func<string, string?>? env = null)
    {
        var group = (env ?? Environment.GetEnvironmentVariable)("VARAR_GROUP");
        return string.IsNullOrEmpty(group) ? null : group;
    }

    /// <summary>The message of a run that picked a group the config does not declare.</summary>
    public static string UnknownGroupMessage(string group, IEnumerable<string> declared)
    {
        var names = declared.Order(StringComparer.Ordinal).ToList();
        return $"VARAR_GROUP={group} names no group in varar.config.json"
            + (names.Count == 0 ? " (it declares no groups)" : $" (declared: {string.Join(", ", names)})");
    }

    /// <summary>
    /// The selector of <paramref name="group"/>, resolved against the project at
    /// <paramref name="root"/>: a glob selector's globs matched against the discovered oaths
    /// <paramref name="oathPaths"/> (POSIX, relative to the root) the way <c>docs</c> is matched, so a
    /// glob never selects an oath <c>docs</c> does not discover; a file selector's text; a tag
    /// selector's tags. Throws <see cref="GroupException"/> for an undeclared group or a missing
    /// selection file.
    /// </summary>
    public static ResolvedSelector Resolve(
        string root, ParsedConfig config, string group, IReadOnlyList<string> oathPaths)
    {
        if (!config.Groups.TryGetValue(group, out var selector))
        {
            throw new GroupException(UnknownGroupMessage(group, config.Groups.Keys));
        }

        switch (selector)
        {
            case Selector.Glob glob:
                return new ResolvedSelector.Glob(
                    [.. oathPaths.Where(path => Discovery.MatchOath(path, glob.Include, glob.Exclude))]);

            case Selector.File file:
                {
                    var abs = Path.GetFullPath(Path.Combine(root, file.Path));
                    if (!System.IO.File.Exists(abs))
                    {
                        throw new GroupException(
                            $"{file.Path}: the selection file of group \"{group}\" does not exist");
                    }

                    return new ResolvedSelector.File(file.Path, System.IO.File.ReadAllText(abs));
                }

            case Selector.Tag tag:
                return new ResolvedSelector.Tag(tag.Tags);

            default:
                throw new ArgumentOutOfRangeException(nameof(selector), selector, "unknown selector");
        }
    }

    /// <summary>
    /// <paramref name="selector"/> as one oath sees it. The adapter selects one oath's examples at a
    /// time, so a selection file's lines for OTHER oaths would be reported as selecting nothing:
    /// they are blanked, keeping line numbers those of the file so messages still point at the
    /// right line. Other selectors are returned as they are.
    /// </summary>
    public static ResolvedSelector ForOath(ResolvedSelector selector, string oathPath) =>
        selector is ResolvedSelector.File file
            ? file with { Text = KeepLines(file.Text, oath => oath == oathPath) }
            : selector;

    /// <summary>
    /// Throws <see cref="SelectionError"/> when a line of a selection file names no discovered oath
    /// — lines that belong to no oath's share, checked once against no examples at all.
    /// </summary>
    public static void CheckStrayLines(ResolvedSelector selector, IReadOnlyList<string> oathPaths)
    {
        if (selector is ResolvedSelector.File file)
        {
            var known = oathPaths.ToHashSet(StringComparer.Ordinal);
            Select.Examples(
                file with { Text = KeepLines(file.Text, oath => !known.Contains(oath)) },
                Array.Empty<SelectableExample>());
        }
    }

    /// <summary>
    /// The keys of <paramref name="examples"/> (all of <paramref name="oathPath"/>) that
    /// <paramref name="selector"/> picks. Throws <see cref="SelectionError"/> when a line of this
    /// oath in a selection file selects nothing.
    /// </summary>
    public static ImmutableHashSet<string> SelectedKeys(
        ResolvedSelector selector, string oathPath, IEnumerable<PlannedExample> examples) =>
        [
            .. Select.Examples(
                ForOath(selector, oathPath),
                [.. examples.Select(ex => new SelectableExample(oathPath, ex.Key, ex.Tags))])
                .Select(ex => ex.Key),
        ];

    private static string KeepLines(string text, Func<string, bool> keep) =>
        string.Join(
            "\n",
            text.Split('\n').Select(line => LineOath(line) is { } oath && keep(oath) ? line : string.Empty));

    // The oath a selection file line names, or null for a blank or # line.
    private static string? LineOath(string raw)
    {
        var line = raw.EndsWith('\r') ? raw[..^1] : raw;
        if (line.Trim().Length == 0 || line.StartsWith('#'))
        {
            return null;
        }

        var tab = line.IndexOf('\t');
        return tab == -1 ? line : line[..tab];
    }
}
