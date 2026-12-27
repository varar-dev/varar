//! Rust sibling of `total.steps.ts` (bundle `36-example-without-sensor`).
//!
//! `I add {int}` is the only stimulus; an example made of nothing else has no
//! sensor.

use std::collections::BTreeMap;
use varar::{HandlerError, Steps};

#[derive(Clone, Default)]
pub struct Ctx {
    pub total: i64,
}

pub fn register(s: &mut Steps<Ctx>) {
    s.stimulus("I add {int}", |ctx: Ctx, n: i64| {
        if n >= 1000 {
            return Err(HandlerError::new(format!("{n} is too much")));
        }
        Ok(Ctx {
            total: ctx.total + n,
        })
    });
    s.sensor("The total is {int}", |ctx: Ctx, _expected: i64| Ok(ctx.total));
    s.sensor("I add amount and expect total", |ctx: Ctx, row: BTreeMap<String, String>| {
        let amount = row.get("amount").cloned().unwrap_or_default();
        let total = ctx.total + amount.parse::<i64>().unwrap_or(0);
        Ok(BTreeMap::from([
            ("amount".to_string(), amount),
            ("total".to_string(), total.to_string()),
        ]))
    });
}

pub fn state() -> Ctx {
    Ctx::default()
}
