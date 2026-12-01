using System.Collections.Immutable;
using System.Text;
using System.Text.RegularExpressions;
using CucumberExpressions;
using CucumberExpressions.Ast;
using CucumberExpressions.Parsing;

namespace Varar.Core;

/// <summary>
/// What the matcher needs from a step expression, derived once when the step is registered rather
/// than once per sentence it is tried against. Port of <c>StepScan</c> in step-index.ts.
/// </summary>
/// <param name="Regex">The expression's regex without its <c>^…$</c> anchors, so it finds the expression anywhere in a sentence.</param>
/// <param name="Tree">The group tree of the anchored regex, which reads a match's parameter groups.</param>
/// <param name="Keywords">
/// Words every sentence matching this expression must contain as whole words — see
/// <see cref="StepIndex.KeywordsOf"/>. Empty when the expression guarantees none.
/// </param>
public sealed record StepScan(Regex Regex, TreeRegexp Tree, ImmutableArray<string> Keywords);

/// <summary>
/// Which steps can possibly match a sentence, answered from the words in it. Without this every
/// step's regex runs against every sentence, and matching a project costs sentences × steps; with
/// it, a sentence only pays for the steps that share a word with it (#130). Port of step-index.ts.
/// <para>
/// It is an optimisation and nothing else: the candidates it returns are a superset of the steps
/// that match, in registration order, so the matcher finds exactly the hits it would find by trying
/// them all.
/// </para>
/// </summary>
/// <param name="ByKeyword">
/// Step positions (indexes into the registry's <c>Steps</c>), each filed under the one keyword of
/// its expression that fewest other steps share.
/// </param>
/// <param name="Unindexed">Steps whose expression guarantees no word — always candidates.</param>
public sealed partial record StepIndex(
    ImmutableDictionary<string, ImmutableArray<int>> ByKeyword,
    ImmutableArray<int> Unindexed)
{
    [GeneratedRegex(@"[\p{L}\p{N}_]+")]
    private static partial Regex WordRe();

    /// <summary>Derives the scan of a compiled step expression.</summary>
    public static StepScan ScanOf(CucumberExpression compiled)
    {
        // cucumber-expressions anchors its regex (^…$); strip the anchors to scan for the
        // expression inside a longer sentence.
        var source = compiled.Regex.ToString();
        if (source.StartsWith('^'))
        {
            source = source[1..];
        }

        if (source.EndsWith('$'))
        {
            source = source[..^1];
        }

        return new StepScan(
            new Regex(source, RegexOptions.None),
            new TreeRegexp(compiled.Regex),
            KeywordsOf(compiled.Source));
    }

    /// <summary>
    /// The words of an expression's literal text that any matching sentence must contain <i>as
    /// whole words</i>, so that looking a sentence's own words up finds the expression.
    /// <para>
    /// Only top-level text counts: an optional <c>(s)</c> may be absent, an alternation <c>a/b</c>
    /// is one of several. And only a word with literal text on both sides of it: the neighbours are
    /// then part of every match, so the word is delimited in the sentence exactly as it is in the
    /// expression. A word at either end of a literal run touches a parameter, a group, or the edge
    /// of the match, and can be glued to more word characters there — <c>{int}kg</c> matches inside
    /// <c>5kg</c>, and <c>log in</c> matches inside <c>blog in</c>. Such an expression is still
    /// found, through another of its words or by being tried against every sentence.
    /// </para>
    /// </summary>
    internal static ImmutableArray<string> KeywordsOf(string expression)
    {
        var keywords = new List<string>();
        var run = new StringBuilder();

        void Flush()
        {
            var text = run.ToString();
            foreach (Match m in WordRe().Matches(text))
            {
                int end = m.Index + m.Length;
                if (m.Index == 0 || end == text.Length)
                {
                    continue;
                }

                // A lone surrogate next to the word could pair up with whatever a parameter
                // matches beside it and become part of the word.
                if (char.IsSurrogate(text[m.Index - 1]) || char.IsSurrogate(text[end]))
                {
                    continue;
                }

                if (!keywords.Contains(m.Value))
                {
                    keywords.Add(m.Value);
                }
            }

            run.Clear();
        }

        var ast = new CucumberExpressionParser().Parse(expression);
        foreach (var node in ast.Nodes ?? [])
        {
            // A text node's text is the literal as it must appear in a sentence (escapes
            // resolved) — the same string the expression's regex is built from.
            if (node.Type == NodeType.TEXT_NODE)
            {
                run.Append(node.Text);
            }
            else
            {
                Flush();
            }
        }

        Flush();
        return [.. keywords];
    }

    /// <summary>Indexes <paramref name="steps"/> by keyword. Port of <c>createStepIndex</c>.</summary>
    public static StepIndex Create(ImmutableArray<StepRegistration> steps)
    {
        var frequency = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var step in steps)
        {
            foreach (var keyword in step.Scan.Keywords)
            {
                frequency[keyword] = frequency.GetValueOrDefault(keyword) + 1;
            }
        }

        var byKeyword = new Dictionary<string, ImmutableArray<int>.Builder>(StringComparer.Ordinal);
        var unindexed = ImmutableArray.CreateBuilder<int>();
        for (int position = 0; position < steps.Length; position++)
        {
            // File the step under its rarest keyword (the first of them on a tie), so a common word
            // like `the` does not make it a candidate for every sentence.
            string? rarest = null;
            foreach (var keyword in steps[position].Scan.Keywords)
            {
                if (rarest is null || frequency[keyword] < frequency[rarest])
                {
                    rarest = keyword;
                }
            }

            if (rarest is null)
            {
                unindexed.Add(position);
                continue;
            }

            if (!byKeyword.TryGetValue(rarest, out var filed))
            {
                filed = ImmutableArray.CreateBuilder<int>();
                byKeyword[rarest] = filed;
            }

            filed.Add(position);
        }

        return new StepIndex(
            byKeyword.ToImmutableDictionary(kv => kv.Key, kv => kv.Value.ToImmutable(), StringComparer.Ordinal),
            unindexed.ToImmutable());
    }

    /// <summary>
    /// Positions of the steps worth trying against <paramref name="sentence"/>, in registration
    /// order — the order the matcher reports hits in, which decides how ties read in an ambiguity
    /// diagnostic. Port of <c>candidateSteps</c>.
    /// </summary>
    public ImmutableArray<int> Candidates(ImmutableArray<StepRegistration> steps, string sentence)
    {
        var words = new HashSet<string>(StringComparer.Ordinal);
        foreach (Match m in WordRe().Matches(sentence))
        {
            words.Add(m.Value);
        }

        var candidates = new List<int>(Unindexed);
        foreach (var word in words)
        {
            if (!ByKeyword.TryGetValue(word, out var filed))
            {
                continue;
            }

            foreach (var position in filed)
            {
                // Filed under one keyword, but a match needs all of them.
                if (steps[position].Scan.Keywords.All(words.Contains))
                {
                    candidates.Add(position);
                }
            }
        }

        candidates.Sort();
        return [.. candidates];
    }
}
