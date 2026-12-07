//! Rust sibling of `flights.steps.ts` (bundle `29-shared-parameter-type`).

use varar::Steps;

#[derive(Clone, Default)]
pub struct Ctx {
    pub dest: String,
}

// Uses {airport}, which places.steps.rs declares. Parameter types live in one
// registry for the whole project, so the name resolves here — and this file
// registers FIRST (bundles register their step files in name order), so the
// bundle also pins that a type may be declared after the steps that use it.
pub fn register(s: &mut Steps<Ctx>) {
    s.stimulus("I fly to {airport}", |_ctx: Ctx, dest: String| Ok(Ctx { dest }));
    // The trailing "." is matched literally, so {word} captures just the code.
    s.sensor("The destination code is {word}.", |ctx: Ctx, _expected: String| Ok(ctx.dest));
}

pub fn state() -> Ctx {
    Ctx::default()
}
