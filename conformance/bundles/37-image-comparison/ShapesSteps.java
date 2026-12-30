package dev.varar.conformance.bundle37;

import dev.varar.Image;
import dev.varar.ImageContent;
import dev.varar.ImageMismatch;
import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Java sibling of {@code shapes.steps.ts} (bundle {@code 37-image-comparison}).
 *
 * <p>An image block is the last slot of the step before it (ADR 0023). The comparators here decode
 * nothing and open nothing: a "drawing" is a word, and it is the right one when it is the image's
 * alt text.
 */
public final class ShapesSteps implements StepDefinitions<ShapesSteps.Drawing> {

    record Drawing(String shape) implements State {}

    private static final Map<String, Integer> CORNERS = Map.of("circle", 0, "triangle", 3, "square", 4);

    @Override
    public void register(Steps<Drawing> s) {
        s.state(() -> new Drawing(""));

        s.stimulus("I draw a {emph}", (Drawing drawing, String shape) -> new Drawing(shape));

        // The image block is the handler's last argument.
        s.stimulus("I trace this:", (Drawing drawing, Image image) -> new Drawing(image.alt()));

        // One slot, the image: the return IS the drawing.
        s.sensor("It looks like this:", (Drawing drawing, Image image) -> drawing.shape());
        s.sensor("As a bitmap it looks like this:", (Drawing drawing, Image image) -> drawing.shape());
        s.sensor("As a photo it looks like this:", (Drawing drawing, Image image) -> drawing.shape());

        // Two slots: the parameter, then the image.
        s.sensor("It has {int} corners and looks like this:", (Drawing drawing, Integer corners, Image image) ->
                List.of(CORNERS.get(drawing.shape()), drawing.shape()));

        // A slot with nothing returned for it.
        s.sensor("I forget what it looks like:", (Drawing drawing, Image image) -> null);

        // No picture of the difference.
        s.comparator("image/svg+xml", (expected, drawn) -> {
            if (expected.alt().equals(drawn)) return Optional.empty();
            return Optional.of(new ImageMismatch(
                    "a " + drawn + ", not a " + expected.alt(),
                    ImageContent.ofText("image/svg+xml", String.valueOf(drawn))));
        });

        // With a picture of the difference.
        s.comparator("image/png", (expected, drawn) -> {
            if (expected.alt().equals(drawn)) return Optional.empty();
            return Optional.of(new ImageMismatch(
                    "a " + drawn + ", not a " + expected.alt(),
                    ImageContent.ofText("image/png", String.valueOf(drawn)),
                    ImageContent.ofText("image/png", expected.alt() + " / " + drawn)));
        });
    }
}
