//! Step definitions for every oath, plus the registry glue.
//!
//! Each step file exposes a `register(&mut Steps<Ctx>)`, and
//! [`build_registry`] threads one builder through them all: a new step file
//! needs a `mod` here and a line there.

// This module is itself named `varar`, so a plain `use varar::…` would be
// ambiguous with the crate — the leading `::` names the extern crate.
use ::varar::{Registry, Steps};

// Step files carry the `.steps.` infix every other port's do, which Rust's
// module resolver does not derive from the module name — hence `#[path]`.
#[path = "deep_thought.steps.rs"]
pub mod deep_thought;

/// This project's step state. Each oath starts from `Ctx::default()`, and a
/// stimulus returns the whole next `Ctx`.
#[derive(Clone, Default)]
pub struct Ctx {}

/// The combined registry for all oaths.
pub fn build_registry() -> Registry {
    let mut s = Steps::<Ctx>::new();
    deep_thought::register(&mut s);
    s.into_registry()
}

/// Fresh initial state per step file. A plain `fn` (not a closure) so the
/// adapter can move it across the libtest thread boundary.
pub fn context_value(_file: &str) -> std::rc::Rc<dyn std::any::Any> {
    std::rc::Rc::new(Ctx::default())
}
