// C# sibling of shapes.steps.ts (bundle 37-image-comparison).
//
// An image block is the last slot of the step before it (ADR 0023). The comparators here decode
// nothing and open nothing: a "drawing" is a word, and it is the right one when it is the image's
// alt text.
using System.Text;
using Varar;
using Varar.Core;

namespace Varar.Corpus.B37;

public static class ShapesSteps
{
    private static readonly Dictionary<string, int> Corners = new(StringComparer.Ordinal)
    {
        ["circle"] = 0,
        ["triangle"] = 3,
        ["square"] = 4,
    };

    public static void Register(Steps s)
    {
        s.Stimulus("I draw a {emph}", (state, shape) => Drawing(((VString)shape).Str));

        // The image block is the handler's last argument.
        s.Stimulus("I trace this:", (state, image) => Drawing(((ImageReference)image).Alt));

        // One slot, the image: the return IS the drawing.
        s.Sensor("It looks like this:", (state, image) => Value.Of(ShapeOf(state)));
        s.Sensor("As a bitmap it looks like this:", (state, image) => Value.Of(ShapeOf(state)));
        s.Sensor("As a photo it looks like this:", (state, image) => Value.Of(ShapeOf(state)));

        // Two slots: the parameter, then the image.
        s.Sensor(
            "It has {int} corners and looks like this:",
            (state, n, image) => Value.List([Value.Of(Corners[ShapeOf(state)]), Value.Of(ShapeOf(state))]));

        // A slot with nothing returned for it.
        s.Sensor("I forget what it looks like:", (state, image) => null);

        // No picture of the difference.
        s.Comparator("image/svg+xml", (expected, returned) =>
        {
            var drawn = ((VString)returned).Str;
            return drawn == expected.Alt
                ? null
                : new ImageMismatch(
                    $"a {drawn}, not a {expected.Alt}",
                    new ImageContent("image/svg+xml", Encoding.UTF8.GetBytes(drawn)));
        });

        // With a picture of the difference.
        s.Comparator("image/png", (expected, returned) =>
        {
            var drawn = ((VString)returned).Str;
            return drawn == expected.Alt
                ? null
                : new ImageMismatch(
                    $"a {drawn}, not a {expected.Alt}",
                    new ImageContent("image/png", Encoding.UTF8.GetBytes(drawn)),
                    new ImageContent("image/png", Encoding.UTF8.GetBytes($"{expected.Alt} / {drawn}")));
        });
    }

    public static Value State() => Drawing(string.Empty);

    private static Value Drawing(string shape) => Value.Map([new("shape", Value.Of(shape))]);

    private static string ShapeOf(Value state) =>
        state is VMap m && m.Entries.TryGetValue("shape", out var v) && v is VString s ? s.Str : string.Empty;
}
