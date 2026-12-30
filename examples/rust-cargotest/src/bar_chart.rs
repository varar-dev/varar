//! A bar per value, as an SVG document.

use std::fmt::Write;

const BAR: i64 = 16;
const GAP: i64 = 8;
const UNIT: i64 = 8;

pub fn bar_chart(values: &[i64]) -> String {
    let tallest = values.iter().copied().max().unwrap_or(0).max(0);
    let width = GAP + values.len() as i64 * (BAR + GAP);
    let height = GAP + tallest * UNIT + GAP;
    let mut svg = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{width}\" height=\"{height}\">\n"
    );
    for (i, value) in values.iter().enumerate() {
        let x = GAP + i as i64 * (BAR + GAP);
        let y = height - GAP - value * UNIT;
        let _ = writeln!(
            svg,
            "  <rect x=\"{x}\" y=\"{y}\" width=\"{BAR}\" height=\"{}\" fill=\"#2662a8\"/>",
            value * UNIT
        );
    }
    svg.push_str("</svg>\n");
    svg
}
