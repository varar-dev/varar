using System.Collections.Immutable;

namespace Varar.Core;

public static class ParamDiff
{
    /// <summary>
    /// Compare a sensor's returned inline actuals against the captured arguments, answering the
    /// cells that differ. Port of <c>param-diff.ts</c>: <paramref name="sourceTexts"/> supplies the
    /// expected side's text and <paramref name="formats"/> renders the actual side (document
    /// notation) when present.
    /// </summary>
    public static ImmutableArray<CellMismatch> CompareParams(
        IReadOnlyList<Value> returned,
        ImmutableArray<Value> expected,
        ImmutableArray<Span> paramSpans,
        IReadOnlyList<string> sourceTexts,
        ImmutableArray<ParameterFormat?> formats)
    {
        var mismatches = ImmutableArray.CreateBuilder<CellMismatch>();
        for (int i = 0; i < expected.Length; i++)
        {
            if (returned[i].Equals(expected[i]))
            {
                continue;
            }

            var format = i < formats.Length ? formats[i] : null;
            var expectedSide = i < sourceTexts.Count
                ? new Side(expected[i], sourceTexts[i])
                : ParamSide(expected[i], format);
            var actualSide = ParamSide(returned[i], format);
            mismatches.Add(new CellMismatch($"cell {i + 1}", paramSpans[i], expectedSide, actualSide)
            {
                // A text the type's format wrote is in the oath's notation (ADR 0024).
                Replacement = actualSide.Fallback ? null : actualSide.Text,
            });
        }

        return mismatches.ToImmutable();
    }

    // One side of a parameter mismatch. The parameter type's format wins when it has one (document
    // notation — the only rendering conformance can pin), then the shared rendering, marked as a
    // fallback.
    private static Side ParamSide(Value value, ParameterFormat? format)
    {
        if (format is not null)
        {
            try
            {
                return new Side(value, format(value));
            }
            catch
            {
                // fall through to the generic rendering
            }
        }

        return new Side(value, CellDiffs.RenderCellValue(value), Fallback: true);
    }
}
