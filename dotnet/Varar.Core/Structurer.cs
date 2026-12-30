using System.Collections.Immutable;
using System.Text.RegularExpressions;

namespace Varar.Core;

/// <summary>
/// Turns the flat block stream into examples under heading scopes. Port of <c>structurer.ts</c>.
/// Paragraph/list-item/blockquote become candidate examples; headings are scope markers; tables and
/// fences immediately following a candidate (no heading or thematic break between) attach to it,
/// otherwise they are orphans.
/// <para>
/// This is pure syntax — it does NOT decide where one example ends and the next begins. Instead
/// each candidate records <c>PrecededByDelimiter</c> (a heading or <c>---</c> sits before it), and
/// the planner groups adjacent matching candidates into examples using that flag, which candidates
/// match a step, and whether the candidate before leaves the example open. See ADR 0012 and
/// ADR 0022.
/// </para>
/// <para>
/// A tag comment (ADR 0020) settles on the block after it: the oath (above the first heading), a
/// section (a heading), an example (a candidate), or nothing.
/// </para>
/// </summary>
public static partial class Structurer
{
    // A tag name (ADR 0020): lower-case letters, digits and hyphens, not starting with a hyphen.
    // The same rule names a group.
    [GeneratedRegex(@"^@([a-z0-9][a-z0-9-]*)$")]
    private static partial Regex TagToken();

    [GeneratedRegex(@"\s+")]
    private static partial Regex Whitespace();

    /// <summary>
    /// The tags of a comment whose WHOLE content is <c>@name</c> tokens separated by whitespace, or
    /// null for any other comment — which is simply ignored.
    /// </summary>
    public static ImmutableArray<string>? TagsOf(string commentText)
    {
        var trimmed = commentText.Trim();
        if (trimmed.Length == 0)
        {
            return null;
        }

        var tags = ImmutableArray.CreateBuilder<string>();
        foreach (var token in Whitespace().Split(trimmed))
        {
            var m = TagToken().Match(token);
            if (!m.Success)
            {
                return null;
            }

            tags.Add(m.Groups[1].Value);
        }

        return tags.ToImmutable();
    }

    /// <summary>The sorted (ordinal), de-duplicated union of tag lists.</summary>
    public static ImmutableArray<string> Union(params IEnumerable<string>[] lists) =>
        [.. lists.SelectMany(l => l).Distinct(StringComparer.Ordinal).OrderBy(t => t, StringComparer.Ordinal)];

    public static Doc Structure(string path, string source, ImmutableArray<Block> blocks, LineIndex? lines = null)
    {
        lines ??= LineIndex.Of(source);
        var examples = new List<Example>();
        var orphanAttachments = ImmutableArray.CreateBuilder<Block>();
        var headings = ImmutableArray.CreateBuilder<Heading>();
        var scopeStack = new List<(int Level, string Text, ImmutableArray<string> Tags)>();
        var tagComments = ImmutableArray.CreateBuilder<TagComment>();

        // Tags on the whole oath: a tag comment above its first heading.
        ImmutableArray<string> oathTags = [];

        // A tag comment waiting for the block after it to say what it tags.
        (ImmutableArray<string> Tags, Span Span)? pending = null;

        ImmutableArray<string> Settle(string target, int? example = null)
        {
            if (pending is not { } p)
            {
                return [];
            }

            pending = null;
            tagComments.Add(new TagComment(p.Tags, p.Span, target, example));
            return p.Tags;
        }

        int lastExampleIdx = -1;
        bool attachmentOpen = false;

        // A heading or thematic break seen since the previous candidate — the next candidate is
        // then delimiter-preceded. Starts true so the first candidate in the file counts as
        // delimiter-preceded (nothing to merge into).
        bool delimiterPending = true;

        foreach (var block in blocks)
        {
            // A tag comment followed by a table, a fence, an image or a `---` tags nothing.
            if (block is Table or Fence or Image or ThematicBreak)
            {
                Settle("nothing");
            }

            switch (block)
            {
                case Comment comment:
                    // Not prose, not a delimiter: it leaves the open example and any attachment
                    // window as they were. Only a tag comment means anything.
                    if (pending is not null)
                    {
                        Settle("nothing");
                    }

                    if (TagsOf(comment.Text) is { } tags)
                    {
                        pending = (tags, comment.Span);
                    }

                    break;

                case Heading heading:
                    ImmutableArray<string> sectionTags = [];
                    if (pending is not null)
                    {
                        if (headings.Count == 0)
                        {
                            oathTags = Union(oathTags, Settle("oath"));
                        }
                        else
                        {
                            sectionTags = Settle("section");
                        }
                    }

                    headings.Add(heading);
                    while (scopeStack.Count > 0 && scopeStack[^1].Level >= heading.Level)
                    {
                        scopeStack.RemoveAt(scopeStack.Count - 1);
                    }

                    scopeStack.Add((heading.Level, heading.Text, sectionTags));
                    attachmentOpen = false;
                    delimiterPending = true;
                    break;

                case Paragraph:
                case ListItem:
                case Blockquote:
                    var own = Settle("example", examples.Count);
                    examples.Add(new Example(
                        [.. scopeStack.Select(s => s.Text)],
                        block.Span,
                        [block],
                        delimiterPending,
                        Union([oathTags, .. scopeStack.Select(s => (IEnumerable<string>)s.Tags), own])));
                    lastExampleIdx = examples.Count - 1;
                    attachmentOpen = true;
                    delimiterPending = false;
                    break;

                case Table:
                case Fence:
                case Image:
                    if (attachmentOpen && lastExampleIdx >= 0)
                    {
                        var prev = examples[lastExampleIdx];
                        var mergedSpan = Span.At(lines, prev.Span.StartOffset, block.Span.EndOffset);
                        examples[lastExampleIdx] = prev with { Span = mergedSpan, Body = prev.Body.Add(block) };
                        break;
                    }

                    orphanAttachments.Add(block);
                    break;

                case ThematicBreak:
                    attachmentOpen = false;
                    delimiterPending = true;
                    break;
            }
        }

        Settle("nothing");

        // A tag comment above the first heading tags the whole oath, including the candidates
        // already seen above it.
        var tagged = oathTags.IsEmpty
            ? examples
            : examples.Select(ex => ex with { Tags = Union(ex.Tags, oathTags) });
        return new Doc(
            path,
            source,
            [.. tagged],
            orphanAttachments.ToImmutable(),
            headings.ToImmutable(),
            tagComments.ToImmutable());
    }
}
