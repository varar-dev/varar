//! Rust sibling of `replacement.steps.ts` (bundle `39-replacement`).
//!
//! Every sensor returns the WRONG value on purpose. The golden pins each
//! mismatched cell's `replacement` (ADR 0024): the exact text that would make
//! the cell pass, or its absence when the core cannot write one.

use varar::Steps;

pub fn register(s: &mut Steps<()>) {
    // {mark} has no format, so its text is only a rendering.
    s.param("mark", r"[A-Z]\d", |g: &[&str]| g[0].to_string(), None);

    s.sensor("The shelf holds {int} books", |_ctx: (), _expected: i64| Ok(6));

    s.sensor("The title is {string}", |_ctx: (), _expected: String| Ok("Dune's end".to_string()));
    s.sensor("The author is {string}", |_ctx: (), _expected: String| {
        Ok("the \"other\" Herbert".to_string())
    });
    s.sensor("The motto is {string}", |_ctx: (), _expected: String| {
        Ok("\"Fear\" isn't it".to_string())
    });

    s.sensor("Books of the genre {word} are here", |_ctx: (), _expected: String| {
        Ok("science".to_string())
    });

    s.sensor("The shelf mark is {mark}", |_ctx: (), _expected: String| Ok("B2".to_string()));

    s.sensor("The blurb reads:", |_ctx: (), _blurb: String| Ok("A girl and a sea.\n".to_string()));
    s.sensor("The dedication reads:", |_ctx: (), _dedication: String| {
        Ok("For the planners.".to_string())
    });

    // The first row's note would end the cell; the second row's is fine.
    s.sensor("The catalogue lists:", |_ctx: (), _rows: Vec<Vec<String>>| {
        Ok(vec![
            vec!["Dune".to_string(), "first | of six".to_string()],
            vec!["Emma".to_string(), "a classic".to_string()],
        ])
    });
}

pub fn state() {}
