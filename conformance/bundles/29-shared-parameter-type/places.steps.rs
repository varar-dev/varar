//! Rust sibling of `places.steps.ts` (bundle `29-shared-parameter-type`).

use varar::Steps;

#[derive(Clone, Default)]
pub struct Ctx {
    // Written by the stimulus and read by no sensor, as in places.steps.ts.
    #[allow(dead_code)]
    pub checked_in_at: String,
}

pub fn register(s: &mut Steps<Ctx>) {
    // Declares {airport} once, for every step file: IATA code, lowercased by
    // parse. flights.steps.rs asserts the lowercasing (the .md says "osl"), so
    // the parse function declared HERE must run for a step THERE.
    s.param("airport", "[A-Z]{3}", |g: &[&str]| g[0].to_lowercase(), None);

    s.stimulus("I check in at {airport}", |_ctx: Ctx, checked_in_at: String| {
        Ok(Ctx { checked_in_at })
    });
}

pub fn state() -> Ctx {
    Ctx::default()
}
