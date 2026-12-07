package dev.varar.conformance.bundle29;

import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;

/**
 * Java sibling of {@code flights.steps.ts} (bundle {@code 29-shared-parameter-type}). Uses
 * {@code {airport}}, which {@link PlacesSteps} declares. Parameter types live in one
 * registry for the whole project, so the name resolves here — and this class loads FIRST
 * (bundles load their step files in name order), so the bundle also pins that a type may
 * be declared after the steps that use it.
 */
public final class FlightsSteps implements StepDefinitions<FlightsSteps.Ctx> {

    record Ctx(String dest) implements State {}

    @Override
    public void register(Steps<Ctx> s) {
        s.state(() -> new Ctx(null));

        s.stimulus("I fly to {airport}", (Ctx ctx, String dest) -> new Ctx(dest));

        // The trailing "." is matched literally, so {word} captures just the code.
        s.sensor("The destination code is {word}.", (Ctx ctx, String expected) -> ctx.dest());
    }
}
