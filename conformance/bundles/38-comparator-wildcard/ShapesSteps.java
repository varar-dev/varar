package dev.varar.conformance.bundle38;

import dev.varar.Image;
import dev.varar.ImageContent;
import dev.varar.ImageMismatch;
import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;
import java.util.Optional;

/** Java sibling of {@code shapes.steps.ts} (bundle {@code 38-comparator-wildcard}). */
public final class ShapesSteps implements StepDefinitions<State.Empty> {

    @Override
    public void register(Steps<State.Empty> s) {
        s.sensor("It looks like this:", (State.Empty state, Image image) -> "square");

        // Registered first, and still not the one a PNG gets.
        s.comparator(
                "image/*",
                (expected, drawn) -> Optional.of(
                        new ImageMismatch("compared by image/*", ImageContent.ofText("image/gif", "square"))));

        s.comparator(
                "image/png",
                (expected, drawn) -> Optional.of(
                        new ImageMismatch("compared by image/png", ImageContent.ofText("image/png", "square"))));
    }
}
