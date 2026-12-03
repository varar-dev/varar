package dev.varar.conformance.bundle27;

import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;

/**
 * Java sibling of {@code nothing.steps.ts} (bundle {@code 27-stimulus-returns-nothing}).
 *
 * <p>The second stimulus returns {@code null} — Java's "nothing". The state it was handed must
 * carry on to the sensor untouched, so {@code a} reads back 1 (#171).
 */
public final class NothingSteps implements StepDefinitions<NothingSteps.Ctx> {

    record Ctx(int a) implements State {}

    @Override
    public void register(Steps<Ctx> s) {
        s.state(() -> new Ctx(0));

        s.stimulus("I set a to 1", (Ctx ctx) -> new Ctx(1));

        s.stimulus("I change nothing", (Ctx ctx) -> null);

        s.sensor("Then a is {int}", (Ctx ctx, Integer a) -> ctx.a());
    }
}
