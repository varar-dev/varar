package dev.varar.conformance.bundle24;

import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;

/** Java sibling of {@code boundaries.steps.ts} / {@code boundaries.steps.py} (bundle {@code 24-matching-boundaries}). */
public final class BoundariesSteps implements StepDefinitions<BoundariesSteps.Ctx> {

    record Ctx() implements State {}

    @Override
    public void register(Steps<Ctx> s) {
        s.state(Ctx::new);

        // `kg` is glued to the parameter: in a sentence it is part of the word `5kg`.
        s.stimulus("it weighs {int}kg", (Ctx ctx, Integer n) -> ctx);

        // `(s)` may be absent, so the sentence's word is `cucumber` or `cucumbers`.
        s.stimulus("I have {int} cucumber(s) in my belly", (Ctx ctx, Integer n) -> ctx);

        // Only one of `red` and `green` is ever in the sentence.
        s.stimulus("the light is red/green", (Ctx ctx) -> ctx);

        // Matches inside `blog in`: an expression is not anchored to word boundaries.
        s.stimulus("log in", (Ctx ctx) -> ctx);

        s.stimulus("the café serves {int} crêpes today", (Ctx ctx, Integer n) -> ctx);

        // No word at all to recognise it by.
        s.stimulus("{int}%", (Ctx ctx, Integer n) -> ctx);
    }
}
