//! Rust sibling of `nothing.steps.ts` (bundle `27-stimulus-returns-nothing`).
//!
//! A Rust stimulus returns `Result<C, _>`, so it cannot return "nothing": the
//! unchanged state is the `ctx` it was handed. The golden is the same either
//! way (#171).

use varar::Steps;

#[derive(Clone, Default)]
pub struct Ctx {
    pub a: i64,
}

pub fn register(s: &mut Steps<Ctx>) {
    s.stimulus("I set a to 1", |_ctx: Ctx| Ok(Ctx { a: 1 }));
    s.stimulus("I change nothing", |ctx: Ctx| Ok(ctx));
    s.sensor("Then a is {int}", |ctx: Ctx, _a: i64| Ok(ctx.a));
}

pub fn state() -> Ctx {
    Ctx::default()
}
