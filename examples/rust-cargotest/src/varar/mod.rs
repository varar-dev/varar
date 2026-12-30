//! Step definitions for every oath, plus the registry glue.
//!
//! Rust has no import-for-side-effect story, so — like the Java/Kotlin/Go/C#
//! ports, and unlike TypeScript/Python's module-scope accumulator — each step
//! file exposes a `register(&mut Steps<Ctx>)` that adds its steps to the
//! injected builder, and [`build_registry`] threads one builder through them
//! all. The state is a **full replacement** value: a stimulus returns the whole
//! next `Ctx`.
//!
//! Note what is absent: `varar::Value`. The context is this crate's own `Ctx`,
//! and every slot arrives as the Rust type the handler declares.

// This module is itself named `varar`, so a plain `use varar::…` would be
// ambiguous with the crate — the leading `::` names the extern crate.
use ::varar::{Registry, Steps};

// Step files carry the `.steps.` infix every other port's do, which Rust's
// module resolver does not derive from the module name — hence `#[path]`.
#[path = "bar_chart.steps.rs"]
pub mod bar_chart;
#[path = "deep_thought.steps.rs"]
pub mod deep_thought;
#[path = "hello_varar.steps.rs"]
pub mod hello_varar;
#[path = "library.steps.rs"]
pub mod library;
#[path = "returns.steps.rs"]
pub mod returns;
#[path = "roman_numerals.steps.rs"]
pub mod roman_numerals;
#[path = "svg_comparator.steps.rs"]
pub mod svg_comparator;
#[path = "tables_and_docstrings.steps.rs"]
pub mod tables_and_docstrings;
#[path = "yahtzee.steps.rs"]
pub mod yahtzee;

use crate::library::{Loan, Money};
use crate::pharmacy::{Order, Pharmacy};

/// This project's step state. `varar-core` keys it per step file, so each oath
/// starts from `Ctx::default()`.
#[derive(Clone, Default)]
pub struct Ctx {
    // hello-varar
    pub greeting: String,
    pub result: i64,
    // library
    pub loans: Vec<Loan>,
    pub fee: Money,
    pub granted: bool,
    // returns
    pub pharmacy: Pharmacy,
    pub item: String,
    pub order: Order,
    // bar-chart
    pub sales: Vec<i64>,
}

/// The combined registry for all oaths.
pub fn build_registry() -> Registry {
    let mut s = Steps::<Ctx>::new();
    hello_varar::register(&mut s);
    deep_thought::register(&mut s);
    tables_and_docstrings::register(&mut s);
    yahtzee::register(&mut s);
    roman_numerals::register(&mut s);
    library::register(&mut s);
    returns::register(&mut s);
    bar_chart::register(&mut s);
    svg_comparator::register(&mut s);
    s.into_registry()
}

/// Fresh initial state per step file. Every oath starts from `Ctx::default()`;
/// `varar-core` keys state per step file, so oaths never see each other's. A
/// plain `fn` (not a closure) so the adapter can move it across the libtest
/// thread boundary.
pub fn context_value(_file: &str) -> std::rc::Rc<dyn std::any::Any> {
    std::rc::Rc::new(Ctx::default())
}
