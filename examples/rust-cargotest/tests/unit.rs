//! Checks the adapter's libtest harness can't express as items: that the config
//! globs discover the six oaths, and that a deliberately-wrong
//! expectation renders a cell mismatch (hello-varar.md's "watch it fail").

use example::varar::{build_registry, context_value};
use std::path::Path;
use varar_cargotest::run_one;
use varar_config::read_config;
use varar_runner::find_oaths;

fn root() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR"))
}

// Every sample oath is discovered. Containment, not equality: the adapter smoke
// contract drops a probe oath into varar/ and needs the suite to fail on THAT,
// not here (conformance/adapter/smoke.sh, diagnostic-fails).
#[test]
fn discovery_matches_config() {
    let config = read_config(root()).unwrap();
    let names: Vec<String> = find_oaths(&config, root())
        .iter()
        .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
        .collect();
    for oath in [
        "deep-thought.md",
        "discounts.md",
        "hello-varar.md",
        "library.md",
        "roman-numerals.md",
        "tables-and-docstrings.md",
        "yahtzee.md",
    ] {
        assert!(names.iter().any(|n| n == oath), "{oath} not discovered in {names:?}");
    }
}

#[test]
fn a_mutated_expectation_fails_with_a_cell_mismatch() {
    let source = std::fs::read_to_string(root().join("varar/hello-varar.md"))
        .unwrap()
        .replace("\"Hello, world!\"", "\"Hello, Varar!\"");
    let err = run_one(
        "hello-varar.md",
        &source,
        "varar/hello-varar.md",
        build_registry,
        context_value,
        0,
        &varar_core::reference::empty_workspace(),
    )
    .expect_err("expected a failure");
    // Expected column is the source token as written (quotes included); actual
    // is what the sensor returned.
    assert!(
        err.contains("Cell mismatch")
            && err.contains("Hello, Varar!")
            && err.contains("Hello, world!"),
        "unexpected failure rendering:\n{err}"
    );
}
