package dev.varar.conformance.bundle35;

import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;

/**
 * Java sibling of {@code coach.steps.ts} (bundle {@code 35-soft-line-breaks}). A soft line break
 * reads as a space: these steps match across wrapped lines, and a {@code {string}} that wraps
 * captures its words joined by one space.
 */
public final class CoachSteps implements StepDefinitions<CoachSteps.Ctx> {

    record Ctx(String coach) implements State {}

    @Override
    public void register(Steps<Ctx> s) {
        s.state(() -> new Ctx(""));

        s.stimulus("agent joins with the agent link as {string}", (Ctx ctx, String coach) -> new Ctx(coach));

        s.sensor("the coach is {string}", (Ctx ctx, String coach) -> ctx.coach());
    }
}
