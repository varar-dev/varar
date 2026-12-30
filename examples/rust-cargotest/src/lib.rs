//! Standalone sample: run Markdown oaths as `cargo test` tests with Varar.
//!
//! - the domain modules (`bar_chart`, `library`, `roman_numerals`, `pharmacy`, `yahtzee`) are the code
//!   under test;
//! - `varar` holds the step definitions plus the registry/context glue.
//!
//! `tests/varar.rs` wires it into `cargo test` via the `varar-cargotest`
//! adapter — one libtest item per Markdown example. Discovery, planning,
//! running, rendering, and drift all live in the shared `var-*` crates now, so
//! the sample carries no runner of its own.

pub mod bar_chart;
pub mod library;
pub mod pharmacy;
pub mod roman_numerals;
pub mod varar;
pub mod yahtzee;
