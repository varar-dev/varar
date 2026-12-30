use std::any::Any;

use ::varar::{HandlerError, Image, ImageContent, ImageMismatch, Steps};

use super::Ctx;

// Varar compares no images itself. This is the project's comparator for SVG:
// it reads the image the oath points at and compares it, as text, with the SVG
// a sensor returned. When they differ it hands back what the sensor drew;
// Varar writes that under .varar/artifacts/ and names it in the run result.
pub fn register(s: &mut Steps<Ctx>) {
    s.comparator("image/svg+xml", |expected: &Image, returned: &dyn Any| {
        let Some(drawn) = returned.downcast_ref::<String>() else {
            return Err(HandlerError::new(
                "a sensor followed by an SVG must return the SVG as text",
            ));
        };
        let actual = ImageContent::new("image/svg+xml", drawn.as_bytes());
        let Ok(baseline) = std::fs::read_to_string(&expected.path) else {
            return Ok(Some(ImageMismatch::new("there is no such image yet", actual)));
        };
        if &baseline == drawn {
            return Ok(None);
        }

        let want: Vec<&str> = baseline.split('\n').collect();
        let got: Vec<&str> = drawn.split('\n').collect();
        let line = got
            .iter()
            .enumerate()
            .position(|(i, text)| want.get(i) != Some(text))
            .unwrap_or(got.len());
        Ok(Some(ImageMismatch::new(format!("differs from line {}", line + 1), actual)))
    });
}
