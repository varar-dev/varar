package dev.varar.conformance.bundle29;

import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Java sibling of {@code places.steps.ts} (bundle {@code 29-shared-parameter-type}).
 * Declares {@code {airport}} once, for every step class: IATA code, lowercased by the
 * parse function. {@link FlightsSteps} asserts the lowercasing (the .md says "osl"), so
 * the parse function declared HERE must run for a step THERE.
 */
public final class PlacesSteps implements StepDefinitions<PlacesSteps.Ctx> {

    record Ctx(String checkedInAt) implements State {}

    @Override
    public void register(Steps<Ctx> s) {
        s.state(() -> new Ctx(null));

        s.param("airport", Pattern.compile("[A-Z]{3}"), groups -> groups[0].toLowerCase(Locale.ROOT));

        s.stimulus("I check in at {airport}", (Ctx ctx, String checkedInAt) -> new Ctx(checkedInAt));

        // Runs after FlightsSteps has written its own state. Each step class has its own
        // state, so this one still holds the check-in; a harness that shared one state
        // between step classes would have lost it, and this sensor fails.
        s.sensor("I checked in at {airport}", (Ctx ctx, String expected) -> ctx.checkedInAt());
    }
}
