using System.Text;
using Varar;
using Varar.Core;

namespace Varar.Example;

// Varar compares no images itself. This is the project's comparator for SVG: it reads the image
// the oath points at and compares it, as text, with the SVG a sensor returned. When they differ it
// hands back what the sensor drew; Varar writes that under .varar/artifacts/ and names it in the
// run result.
public static class SvgComparatorSteps
{
    public static void Register(Steps s)
    {
        s.Comparator("image/svg+xml", (expected, returned) =>
        {
            if (returned is not VString { Str: var drawn })
            {
                throw new HandlerException("a sensor followed by an SVG must return the SVG as text");
            }

            var actual = new ImageContent("image/svg+xml", Encoding.UTF8.GetBytes(drawn));
            if (!File.Exists(expected.Path))
            {
                return new ImageMismatch("there is no such image yet", actual);
            }

            var baseline = File.ReadAllText(expected.Path, Encoding.UTF8);
            if (baseline == drawn)
            {
                return null;
            }

            var want = baseline.Split('\n');
            var got = drawn.Split('\n');
            var line = got.Length;
            for (var i = 0; i < got.Length; i++)
            {
                if (i >= want.Length || got[i] != want[i])
                {
                    line = i;
                    break;
                }
            }

            return new ImageMismatch($"differs from line {line + 1}", actual);
        });
    }
}
