//! Rust sibling of `boundaries.steps.ts` (bundle `24-matching-boundaries`).

use varar::Steps;

pub fn register(s: &mut Steps<()>) {
    // `kg` is glued to the parameter: in a sentence it is part of the word `5kg`.
    s.stimulus("it weighs {int}kg", |ctx: (), _n: i64| Ok(ctx));
    // `(s)` may be absent, so the sentence's word is `cucumber` or `cucumbers`.
    s.stimulus("I have {int} cucumber(s) in my belly", |ctx: (), _n: i64| Ok(ctx));
    // Only one of `red` and `green` is ever in the sentence.
    s.stimulus("the light is red/green", |ctx: ()| Ok(ctx));
    // Matches inside `blog in`: an expression is not anchored to word boundaries.
    s.stimulus("log in", |ctx: ()| Ok(ctx));
    s.stimulus("the café serves {int} crêpes today", |ctx: (), _n: i64| Ok(ctx));
    // No word at all to recognise it by.
    s.stimulus("{int}%", |ctx: (), _n: i64| Ok(ctx));
}

pub fn state() {}
