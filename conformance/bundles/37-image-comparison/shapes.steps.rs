//! Rust sibling of `shapes.steps.ts` (bundle `37-image-comparison`).
//!
//! An image block is the last slot of the step before it (ADR 0023). The
//! comparators here decode nothing and open nothing: a "drawing" is a word, and
//! it is the right one when it is the image's alt text.

use std::any::Any;

use varar::{HandlerError, Image, ImageContent, ImageMismatch, Steps};

#[derive(Clone, Default)]
pub struct Ctx {
    pub shape: String,
}

fn corners(shape: &str) -> i64 {
    match shape {
        "triangle" => 3,
        "square" => 4,
        _ => 0,
    }
}

fn word(drawn: &dyn Any) -> Result<&str, HandlerError> {
    drawn
        .downcast_ref::<String>()
        .map(String::as_str)
        .ok_or_else(|| HandlerError::new("a drawing is a word"))
}

pub fn register(s: &mut Steps<Ctx>) {
    s.stimulus("I draw a {emph}", |_ctx: Ctx, shape: String| Ok(Ctx { shape }));

    // The image block is the handler's last argument.
    s.stimulus("I trace this:", |_ctx: Ctx, image: Image| Ok(Ctx { shape: image.alt }));

    // One slot, the image: the return IS the drawing.
    s.sensor("It looks like this:", |ctx: Ctx, _image: Image| Ok(ctx.shape));
    s.sensor("As a bitmap it looks like this:", |ctx: Ctx, _image: Image| Ok(ctx.shape));
    s.sensor("As a photo it looks like this:", |ctx: Ctx, _image: Image| Ok(ctx.shape));

    // Two slots: the parameter, then the image.
    s.sensor("It has {int} corners and looks like this:", |ctx: Ctx, _n: i64, _image: Image| {
        Ok((corners(&ctx.shape), ctx.shape))
    });

    // A slot with nothing returned for it.
    s.sensor("I forget what it looks like:", |_ctx: Ctx, _image: Image| Ok(()));

    // No picture of the difference.
    s.comparator("image/svg+xml", |expected: &Image, drawn: &dyn Any| {
        let drawn = word(drawn)?;
        if drawn == expected.alt {
            return Ok(None);
        }
        Ok(Some(ImageMismatch::new(
            format!("a {drawn}, not a {}", expected.alt),
            ImageContent::new("image/svg+xml", drawn),
        )))
    });

    // With a picture of the difference.
    s.comparator("image/png", |expected: &Image, drawn: &dyn Any| {
        let drawn = word(drawn)?;
        if drawn == expected.alt {
            return Ok(None);
        }
        Ok(Some(
            ImageMismatch::new(
                format!("a {drawn}, not a {}", expected.alt),
                ImageContent::new("image/png", drawn),
            )
            .with_difference(ImageContent::new("image/png", format!("{} / {drawn}", expected.alt))),
        ))
    });
}

pub fn state() -> Ctx {
    Ctx::default()
}
