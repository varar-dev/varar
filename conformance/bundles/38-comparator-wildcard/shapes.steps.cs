// C# sibling of shapes.steps.ts (bundle 38-comparator-wildcard).
using System.Text;
using Varar;
using Varar.Core;

namespace Varar.Corpus.B38;

public static class ShapesSteps
{
    public static void Register(Steps s)
    {
        s.Sensor("It looks like this:", (state, image) => Value.Of("square"));

        // Registered first, and still not the one a PNG gets.
        s.Comparator("image/*", (expected, returned) => new ImageMismatch(
            "compared by image/*",
            new ImageContent("image/gif", Encoding.UTF8.GetBytes("square"))));

        s.Comparator("image/png", (expected, returned) => new ImageMismatch(
            "compared by image/png",
            new ImageContent("image/png", Encoding.UTF8.GetBytes("square"))));
    }

    public static Value State() => Value.Null;
}
