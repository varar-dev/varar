using System.Globalization;
using System.Text;

namespace Varar.Example;

// The code under test for bar-chart.md.
public static class BarChart
{
    private const int Bar = 16;
    private const int Gap = 8;
    private const int Unit = 8;

    // A bar per value, as an SVG document.
    public static string Draw(IReadOnlyList<int> values)
    {
        var tallest = values.Count == 0 ? 0 : Math.Max(0, values.Max());
        var width = Gap + (values.Count * (Bar + Gap));
        var height = Gap + (tallest * Unit) + Gap;
        var svg = new StringBuilder();
        svg.Append(CultureInfo.InvariantCulture, $"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{width}\" height=\"{height}\">\n");
        for (var i = 0; i < values.Count; i++)
        {
            var x = Gap + (i * (Bar + Gap));
            var y = height - Gap - (values[i] * Unit);
            svg.Append(
                CultureInfo.InvariantCulture,
                $"  <rect x=\"{x}\" y=\"{y}\" width=\"{Bar}\" height=\"{values[i] * Unit}\" fill=\"#2662a8\"/>\n");
        }

        return svg.Append("</svg>\n").ToString();
    }
}
