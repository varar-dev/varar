package dev.varar.conformance.bundle39;

import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;
import java.util.List;
import java.util.regex.Pattern;

/**
 * Java sibling of {@code replacement.steps.ts} (bundle {@code 39-replacement}). Every sensor
 * returns the WRONG value on purpose. The golden pins each mismatched cell's {@code
 * replacement} (ADR 0024): the exact text that would make the cell pass, or its absence when
 * the core cannot write one.
 */
public final class ReplacementSteps implements StepDefinitions<ReplacementSteps.Ctx> {

    record Ctx() implements State {}

    @Override
    public void register(Steps<Ctx> s) {
        s.state(Ctx::new);

        // {mark} has no format, so its text is only a rendering.
        s.param("mark", Pattern.compile("[A-Z]\\d"));

        s.sensor("The shelf holds {int} books", (Ctx ctx, Integer books) -> 6);

        s.sensor("The title is {string}", (Ctx ctx, String title) -> "Dune's end");
        s.sensor("The author is {string}", (Ctx ctx, String author) -> "the \"other\" Herbert");
        s.sensor("The motto is {string}", (Ctx ctx, String motto) -> "\"Fear\" isn't it");

        s.sensor("Books of the genre {word} are here", (Ctx ctx, String genre) -> "science");

        s.sensor("The shelf mark is {mark}", (Ctx ctx, String mark) -> "B2");

        s.sensor("The blurb reads:", (Ctx ctx, String blurb) -> "A girl and a sea.\n");
        s.sensor("The dedication reads:", (Ctx ctx, String dedication) -> "For the planners.");

        // The first row's note would end the cell; the second row's is fine.
        s.sensor(
                "The catalogue lists:",
                (Ctx ctx, List<List<String>> rows) ->
                        List.of(List.of("Dune", "first | of six"), List.of("Emma", "a classic")));
    }
}
