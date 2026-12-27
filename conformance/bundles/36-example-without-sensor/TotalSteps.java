package dev.varar.conformance.bundle36;

import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;
import java.util.Map;

/**
 * Java sibling of {@code total.steps.ts} (bundle {@code 36-example-without-sensor}). An example in
 * which only {@code I add} matches has no sensor.
 */
public final class TotalSteps implements StepDefinitions<TotalSteps.Ctx> {

    record Ctx(int total) implements State {}

    @Override
    public void register(Steps<Ctx> s) {
        s.state(() -> new Ctx(0));

        s.stimulus("I add {int}", (Ctx ctx, Integer n) -> {
            if (n >= 1000) throw new IllegalStateException(n + " is too much");
            return new Ctx(ctx.total() + n);
        });

        s.sensor("The total is {int}", (Ctx ctx, Integer n) -> ctx.total());

        s.sensor("I add amount and expect total", (Ctx ctx, Map<String, String> row) -> {
            int total = ctx.total() + Integer.parseInt(row.get("amount"));
            return Map.of("amount", row.get("amount"), "total", String.valueOf(total));
        });
    }
}
