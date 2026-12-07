package dev.varar.runner.fixtures;

import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;

/**
 * A step-definition fixture that USES the custom parameter type "color" without declaring
 * it — {@link GammaSteps} does. Used by {@code StepLoaderTest} to verify that parameter
 * types live in one registry for the whole run: loaded with {@code GammaSteps} (in either
 * order) the name resolves; loaded alone it is undefined.
 */
public final class ZetaSteps implements StepDefinitions<ZetaSteps.Ctx> {

    public record Ctx(String color) implements State {}

    @Override
    public void register(Steps<Ctx> s) {
        s.state(() -> new Ctx(""));
        s.stimulus("zeta paints it {color}", (Ctx ctx, String color) -> new Ctx(color));
    }
}
