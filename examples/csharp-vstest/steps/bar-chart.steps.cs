using Varar;
using Varar.Core;
using static Varar.Example.StepHelpers;

namespace Varar.Example;

public static class BarChartSteps
{
    public static void Register(Steps s)
    {
        s.State(() => VMap(("sales", Value.List([]))));

        s.Stimulus("Sales were {int}, {int} and {int}", (state, a, b, c) =>
            VMap(("sales", Value.List([a, b, c]))));

        // The image after the sentence is this sensor's one slot: it returns the chart it drew,
        // and the comparator registered for SVG decides whether it is the one in the oath.
        s.Sensor("The chart looks like this:", (state, image) =>
            Value.Of(BarChart.Draw([.. ((VList)state["sales"]).Items.Select(v => (int)AsInt(v))])));
    }
}
