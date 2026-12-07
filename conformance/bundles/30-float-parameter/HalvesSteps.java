package dev.varar.conformance.bundle30;

import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;
import java.util.List;

/**
 * Java sibling of {@code halves.steps.ts} (bundle {@code 30-float-parameter}). The
 * built-in {@code {float}}: a whole number, a negative fraction and an exponent all
 * match it, and arrive as {@link Float}.
 */
public final class HalvesSteps implements StepDefinitions<State.Empty> {

    @Override
    public void register(Steps<State.Empty> s) {
        s.sensor("Half of {float} is {float}.", (State.Empty state, Float x, Float half) -> List.of(x, x / 2));
    }
}
