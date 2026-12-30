//! Rust sibling of `shapes.steps.ts` (bundle `38-comparator-wildcard`).

use std::any::Any;

use varar::{Image, ImageContent, ImageMismatch, Steps};

#[derive(Clone, Default)]
pub struct Ctx;

pub fn register(s: &mut Steps<Ctx>) {
    s.sensor("It looks like this:", |_ctx: Ctx, _image: Image| Ok("square".to_string()));

    // Registered first, and still not the one a PNG gets.
    s.comparator("image/*", |_expected: &Image, _drawn: &dyn Any| {
        Ok(Some(ImageMismatch::new(
            "compared by image/*",
            ImageContent::new("image/gif", "square"),
        )))
    });

    s.comparator("image/png", |_expected: &Image, _drawn: &dyn Any| {
        Ok(Some(ImageMismatch::new(
            "compared by image/png",
            ImageContent::new("image/png", "square"),
        )))
    });
}

pub fn state() -> Ctx {
    Ctx
}
