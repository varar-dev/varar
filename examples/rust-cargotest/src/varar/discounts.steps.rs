use super::Ctx;
use ::varar::Steps;

pub fn register(s: &mut Steps<Ctx>) {
    s.stimulus("orders with {word}", |mut ctx: Ctx, code: String| {
        ctx.outcome = ctx.store.order(&code).to_string();
        ctx.code = code;
        Ok(ctx)
    });

    s.stimulus("cancels the order", |mut ctx: Ctx| {
        ctx.store.cancel(&ctx.code);
        Ok(ctx)
    });

    s.sensor("the code is {word}.", |ctx: Ctx, _expected: String| Ok(ctx.outcome));
}
