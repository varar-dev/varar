fn main() {
    varar_cargotest::run(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")),
        example::varar::build_registry,
        example::varar::context_value,
    );
}
