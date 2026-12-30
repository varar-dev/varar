package varar;

import dev.varar.Image;
import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;
import examples.BarChart;
import java.util.List;

public final class BarChartSteps implements StepDefinitions<BarChartSteps.Ctx> {

    record Ctx(List<Integer> sales) implements State {}

    @Override
    public void register(Steps<Ctx> s) {
        s.state(() -> new Ctx(List.of()));

        s.stimulus(
                "Sales were {int}, {int} and {int}",
                (Ctx ctx, Integer a, Integer b, Integer c) -> new Ctx(List.of(a, b, c)));

        // The image after the sentence is this sensor's one slot: it returns the chart it drew,
        // and the comparator registered for SVG decides whether it is the one in the oath.
        s.sensor("The chart looks like this:", (Ctx ctx, Image image) -> BarChart.barChart(ctx.sales()));
    }
}
