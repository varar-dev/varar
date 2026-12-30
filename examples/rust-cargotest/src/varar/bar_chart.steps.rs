use ::varar::{Image, Steps};

use super::Ctx;
use crate::bar_chart::bar_chart;

pub fn register(s: &mut Steps<Ctx>) {
    s.stimulus("Sales were {int}, {int} and {int}", |ctx: Ctx, a: i64, b: i64, c: i64| {
        Ok(Ctx {
            sales: vec![a, b, c],
            ..ctx
        })
    });

    // The image after the sentence is this sensor's one slot: it returns the
    // chart it drew, and the comparator registered for SVG decides whether it
    // is the one in the oath.
    s.sensor("The chart looks like this:", |ctx: Ctx, _image: Image| Ok(bar_chart(&ctx.sales)));
}
