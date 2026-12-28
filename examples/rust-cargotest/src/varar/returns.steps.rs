use super::Ctx;
use ::varar::{HandlerError, Steps};

pub fn register(s: &mut Steps<Ctx>) {
    s.stimulus(
        "pharmacy has {int} boxes of {word} in stock",
        |mut ctx: Ctx, count: i64, item: String| {
            ctx.pharmacy.add_stock(&item, count);
            ctx.item = item;
            Ok(ctx)
        },
    );

    s.stimulus("orders {int} box", |mut ctx: Ctx, quantity: i64| {
        ctx.order = ctx.pharmacy.place_order(&ctx.item, quantity);
        Ok(ctx)
    });

    s.stimulus("returns it unopened", |mut ctx: Ctx| {
        ctx.pharmacy.return_order(&ctx.order);
        Ok(ctx)
    });

    s.sensor("gets her money back", |ctx: Ctx| {
        if !ctx.pharmacy.is_refunded(&ctx.order) {
            return Err(HandlerError::new("expected a refund"));
        }
        Ok(())
    });

    s.sensor("pharmacy has {int} boxes left", |ctx: Ctx, _expected: i64| {
        Ok(ctx.pharmacy.stock_of(&ctx.item))
    });
}
