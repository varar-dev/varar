//! Rust sibling of `coach.steps.ts` (bundle `35-soft-line-breaks`).
//!
//! A soft line break reads as a space: these steps match across wrapped lines,
//! and a {string} that wraps captures its words joined by one space.

use varar::Steps;

#[derive(Clone, Default)]
pub struct Ctx {
    pub coach: String,
}

pub fn register(s: &mut Steps<Ctx>) {
    s.stimulus("agent joins with the agent link as {string}", |_ctx: Ctx, coach: String| {
        Ok(Ctx { coach })
    });
    s.sensor("the coach is {string}", |ctx: Ctx, _expected: String| Ok(ctx.coach));
}

pub fn state() -> Ctx {
    Ctx::default()
}
