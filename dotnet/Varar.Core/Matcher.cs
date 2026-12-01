using System.Collections.Immutable;
using System.Text.RegularExpressions;
using CuGroup = CucumberExpressions.Parsing.Group;

namespace Varar.Core;

/// <summary>A parameter's sentence-relative span (UTF-16 offsets).</summary>
public sealed record ParamSpan(int Start, int End);

/// <summary>A step matched against a sentence, with sentence-relative offsets. Port of <c>matcher.ts</c>.</summary>
public sealed record Hit(
    string Expression,
    StepRegistration StepDef,
    int MatchStart,
    int MatchEnd,
    ImmutableArray<Value> Args,
    ImmutableArray<ParamSpan> ParamSpans,
    ImmutableArray<ParameterFormat?> Formats);

public abstract record ResolvedSteps
{
    public sealed record Ok(ImmutableArray<Hit> Steps) : ResolvedSteps;

    public sealed record Ambiguous(ImmutableArray<AmbiguityCollision> Collisions) : ResolvedSteps;
}

public sealed record AmbiguityCollision(int MatchStart, int MatchEnd, ImmutableArray<Hit> Candidates);

public static class Matcher
{
    /// <summary>
    /// Every place a step expression matches inside <paramref name="sentence"/>, in registration
    /// order. <paramref name="index"/> only narrows which steps are tried (see <see cref="StepIndex"/>)
    /// and never changes the answer: without one, every step is tried. A caller matching many
    /// sentences against one registry builds it once with <see cref="StepIndex.Create"/>.
    /// </summary>
    public static ImmutableArray<Hit> FindHits(string sentence, Registry registry, StepIndex? index = null)
    {
        var hits = ImmutableArray.CreateBuilder<Hit>();
        var positions = index is null
            ? Enumerable.Range(0, registry.Steps.Length)
            : index.Candidates(registry.Steps, sentence);
        foreach (var position in positions)
        {
            var step = registry.Steps[position];
            var parameterTypes = step.Compiled.ParameterTypes;

            foreach (Match m in step.Scan.Regex.Matches(sentence))
            {
                CuGroup? group = step.Scan.Tree.Match(m.Value);
                var children = group?.Children ?? [];

                var args = ImmutableArray.CreateBuilder<Value>();
                var paramSpans = ImmutableArray.CreateBuilder<ParamSpan>();
                var formats = ImmutableArray.CreateBuilder<ParameterFormat?>();
                for (int i = 0; i < children.Count; i++)
                {
                    var child = children[i];
                    var pt = i < parameterTypes.Length ? parameterTypes[i] : null;
                    args.Add(pt is VararParameterType vpt ? vpt.Transform(child.GetValues()) : Value.Of(child.Value));
                    paramSpans.Add(new ParamSpan(m.Index + child.Start, m.Index + child.End));
                    formats.Add(pt is not null && registry.Formats.TryGetValue(pt.Name, out var f) ? f : null);
                }

                hits.Add(new Hit(
                    step.Expression,
                    step,
                    m.Index,
                    m.Index + m.Value.Length,
                    args.ToImmutable(),
                    paramSpans.ToImmutable(),
                    formats.ToImmutable()));
            }
        }

        return hits.ToImmutable();
    }

    public static ResolvedSteps ResolveHits(ImmutableArray<Hit> hits)
    {
        if (hits.Length == 0)
        {
            return new ResolvedSteps.Ok([]);
        }

        // Sort by start, then longest first (stable).
        var sorted = hits
            .Select((h, index) => (h, index))
            .OrderBy(t => t.h.MatchStart)
            .ThenByDescending(t => t.h.MatchEnd - t.h.MatchStart)
            .ThenBy(t => t.index)
            .Select(t => t.h)
            .ToList();

        var collisions = ImmutableArray.CreateBuilder<AmbiguityCollision>();
        for (int i = 0; i < sorted.Count; i++)
        {
            var here = sorted[i];
            List<Hit> tied = [here];
            int j = i + 1;
            while (j < sorted.Count)
            {
                var candidate = sorted[j];
                if (candidate.MatchStart == here.MatchStart &&
                    candidate.MatchEnd - candidate.MatchStart == here.MatchEnd - here.MatchStart)
                {
                    tied.Add(candidate);
                    j++;
                }
                else
                {
                    break;
                }
            }

            if (tied.Count > 1)
            {
                collisions.Add(new AmbiguityCollision(here.MatchStart, here.MatchEnd, [.. tied]));
            }

            i = j - 1;
        }

        if (collisions.Count > 0)
        {
            return new ResolvedSteps.Ambiguous(collisions.ToImmutable());
        }

        var steps = ImmutableArray.CreateBuilder<Hit>();
        int cursor = -1;
        foreach (var hit in sorted)
        {
            if (hit.MatchStart < cursor)
            {
                continue;
            }

            steps.Add(hit);
            cursor = hit.MatchEnd;
        }

        return new ResolvedSteps.Ok(steps.ToImmutable());
    }
}
