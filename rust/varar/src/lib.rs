//! `varar` — the author facade over [`varar_core`].
//!
//! Rust uses the **injected-Registrar** author model (ADR 0006): a step file
//! exposes a `register(&mut Steps<C>)` that adds its steps explicitly, rather
//! than the module-scope accumulator TypeScript/Python use. There is therefore
//! no `defineState`/`steps()` side-effecting global here.
//!
//! The builder only collects declarations; [`Steps::into_registry`] compiles
//! them all at once. Custom parameter types are therefore one registry for the
//! whole project: a type one step file declares with `s.param(…)` is usable by
//! name in every other step file, whatever order they register in.
//!
//! The surface is deliberately small: [`Steps`] is generic in **your** context
//! type, slots arrive as **your** Rust types, and a sensor returns one value per
//! slot. The core's dynamic `Value` is an escape hatch, not the way you write
//! steps. This crate is also where the
//! registry/plan/trace conformance gates live (see `tests/conformance.rs`),
//! mirroring the Java `var` module: they need both `varar-core`'s pipeline and
//! the author surface every bundle fixture is written against.

mod steps;
mod value_conv;

pub use steps::{IntoSensor, IntoStimulus, Steps, WithImage};
pub use value_conv::{FromSlot, ToSlot};

// The image block after a step (ADR 0023), as the step and the project's
// comparator get it; and what a comparator hands back when two images differ.
pub use varar_core::comparator::{ImageContent, ImageMismatch, ImageReference as Image};
pub use varar_core::error::{HandlerError, RegistryError};
pub use varar_core::registry::Registry;

// Releasing what a state acquired (ADR 0021) is Rust's own `Drop`: what the
// state holds implements `Drop`, and when an example ends every state it
// created is dropped, last created first, whatever happened. That includes the
// states a stimulus replaced: none is dropped while the example runs. The
// state holds the resource through an `Rc`, not directly, because each step
// receives a clone of the state: a `Drop` on the state type itself would run
// after every step. A panic in `drop`
// is a release error, reported beside the example's own failure. A factory may
// take the example's `RunContext` and keep it, to see in `drop` whether the
// example failed:
//
//     fn state(run: &RunContext) -> Ctx {
//         Ctx { page: Rc::new(Page::open(run.clone())) }
//     }
//     impl Drop for Page {
//         fn drop(&mut self) {
//             if self.run.failure().is_some() { self.screenshot() }
//         }
//     }
//
// `fail_release` is a panic in `drop` that cannot abort the process when a
// sibling field's drop is already panicking.
pub use varar_core::release::{RunContext, fail_release};

// `Value` is the core's wire model, not part of the authoring surface: slots
// arrive as your own Rust types (see `FromSlot`), the context is your own type,
// and a sensor returns its slots' types. It is re-exported only as the escape
// hatch for a slot with no natural Rust spelling.
pub use varar_core::value::Value;
