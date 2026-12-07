//! Rust sibling of `halves.steps.ts` (bundle `30-float-parameter`).
//!
//! The built-in {float}: a whole number, a negative fraction and an exponent
//! all match it, and arrive as `f64`.

use varar::Steps;

pub fn register(s: &mut Steps<()>) {
    s.sensor("Half of {float} is {float}.", |_ctx: (), x: f64, _half: f64| Ok((x, x / 2.0)));
}

pub fn state() {}
