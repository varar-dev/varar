//! Rust sibling of `places.steps.ts` (bundle `29-shared-parameter-type`).

use varar::Steps;

#[derive(Clone, Default)]
pub struct Ctx {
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
    // Runs after flights.steps.rs has written its own state. Each step file has
    // its own state, so this one still holds the check-in; a harness that
    // shared one state between step files would have lost it, and this sensor
    // fails.
    s.sensor("I checked in at {airport}", |ctx: Ctx, _expected: String| Ok(ctx.checked_in_at));
}

pub fn state() -> Ctx {
    Ctx::default()
}
