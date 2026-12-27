//! `varar-runner` — the imperative shell shared by var test-runner adapters.
//!
//! Oath discovery (the shared glob semantics), planning/running examples,
//! failure rendering, and the filesystem `varar.lock` baseline store for
//! drift. Contains no pipeline logic — it delegates to `varar-core`. Steps are
//! supplied by the caller (Rust compiles step files in; there is no dynamic
//! `load_steps`), as a `Registry` plus a context factory.
//!
// `run_example` surfaces varar-core's `StepFailure` by value, matching that
// crate's own `#![allow(clippy::result_large_err)]` public-API choice.
#![allow(clippy::result_large_err)]

pub mod baseline_store;
pub mod discovery;
pub mod group;
pub mod render;
pub mod results;
pub mod run;

pub use baseline_store::FileBaselineStore;
pub use discovery::{find_files, find_oaths, match_oath, oath_path};
pub use group::{group_from, group_from_env, resolve_group, unknown_group_message};
pub use render::render_failure;
pub use results::{Results, result_file_path, write_oath_results};
pub use run::{example_names, plan_oath, plan_oath_with_levels, run_example, run_example_in_group};
