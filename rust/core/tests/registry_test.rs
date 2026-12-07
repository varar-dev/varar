//! Port of `RegistryTest.java` / `registry.test.ts`. Java's `Pattern.compile(...)`
//! becomes a bare regexp `&str`; the `assertThrows(UnsupportedOperationException)`
//! immutability clause is dropped (Rust values are immutable).

use std::rc::Rc;
use varar_core::error::RegistryError;
use varar_core::handler::Handler;
use varar_core::registry::{
    CustomParameterType, Definitions, ParameterTypeDefinition, ParseFn, StepDefinition, add_step,
    build_registry, create_registry, define_parameter_type,
};
use varar_core::step_kind::StepKind;
use varar_core::value::Value;

#[test]
fn create_registry_returns_an_empty_registry_with_default_parameter_types() {
    let r = create_registry();
    assert_eq!(0, r.steps.len());
}

#[test]
fn add_step_returns_a_new_registry_original_is_unchanged() {
    let r0 = create_registry();
    let r1 = add_step(&r0, "I have {int} cukes", "steps.ts", 1, Handler::noop(), None).unwrap();
    assert_eq!(0, r0.steps.len());
    assert_eq!(1, r1.steps.len());
    assert_eq!("I have {int} cukes", r1.steps[0].expression);
}

#[test]
fn define_parameter_type_makes_a_custom_type_available_to_subsequent_step_compilations() {
    let r = create_registry();
    let with_type =
        define_parameter_type(&r, "airport", "[A-Z]{3}", Rc::new(|g: &[&str]| Value::from(g[0])))
            .unwrap();
    assert!(
        add_step(&with_type, "I fly to {airport}", "steps.ts", 1, Handler::noop(), None).is_ok()
    );
}

#[test]
fn define_parameter_type_returned_step_actually_matches_the_regex_at_runtime() {
    let r = create_registry();
    let r = define_parameter_type(
        &r,
        "airport",
        "[A-Z]{3}",
        Rc::new(|g: &[&str]| Value::from(g[0].to_lowercase())),
    )
    .unwrap();
    let r = add_step(&r, "I fly to {airport}", "steps.ts", 1, Handler::noop(), None).unwrap();
    let matched = r.steps[0].compiled.match_whole("I fly to LHR");
    assert!(matched.is_some());
    assert_eq!(Value::from("lhr"), matched.unwrap()[0].value);
}

#[test]
fn add_step_throws_on_duplicate_expressions_listing_both_source_positions() {
    let r = create_registry();
    let with_first = add_step(&r, "I have {int} cukes", "a.ts", 3, Handler::noop(), None).unwrap();
    let err = match add_step(&with_first, "I have {int} cukes", "b.ts", 9, Handler::noop(), None) {
        Ok(_) => panic!("expected a duplicate-step error"),
        Err(e) => e,
    };
    let RegistryError::DuplicateStep(msg) = err else {
        panic!("expected duplicate error")
    };
    assert!(msg.contains("duplicate step definition"));
    assert!(msg.contains("a.ts:3"));
    assert!(msg.contains("b.ts:9"));
}

#[test]
fn add_step_carries_the_step_kind_through_to_the_registration() {
    let r = add_step(
        &create_registry(),
        "I greet {string}",
        "a.steps.ts",
        1,
        Handler::noop(),
        Some(StepKind::Sensor),
    )
    .unwrap();
    assert_eq!(Some(StepKind::Sensor), r.steps[0].kind);
}

#[test]
fn kind_is_optional_legacy_step_path() {
    let r =
        add_step(&create_registry(), "I greet {string}", "a.steps.ts", 1, Handler::noop(), None)
            .unwrap();
    assert_eq!(None, r.steps[0].kind);
}

#[test]
fn define_parameter_type_records_the_custom_type_immutably() {
    let r0 = create_registry();
    assert_eq!(Vec::<CustomParameterType>::new(), r0.custom_parameter_types);
    let r1 =
        define_parameter_type(&r0, "airport", "[A-Z]{3}", Rc::new(|g: &[&str]| Value::from(g[0])))
            .unwrap();
    assert_eq!(vec![CustomParameterType::new("airport", "[A-Z]{3}")], r1.custom_parameter_types);
    // The original registry value is untouched.
    assert_eq!(Vec::<CustomParameterType>::new(), r0.custom_parameter_types);
}

fn step_at(expression: &str, file: &str, line: usize) -> StepDefinition {
    StepDefinition {
        expression: expression.to_string(),
        source_file: file.to_string(),
        source_line: line,
        handler: Handler::noop(),
        kind: Some(StepKind::Stimulus),
    }
}

fn airport_at(file: &str, line: usize) -> ParameterTypeDefinition {
    ParameterTypeDefinition {
        name: "airport".to_string(),
        regexp: "[A-Z]{3}".to_string(),
        parse: Rc::new(|g: &[&str]| Value::from(g[0].to_lowercase())),
        format: None,
        source_file: file.to_string(),
        source_line: line,
    }
}

#[test]
fn build_registry_resolves_a_type_declared_after_the_step_that_uses_it() {
    let definitions = Definitions::new()
        .with_step(step_at("I fly to {airport}", "flights.steps.rs", 3))
        .with_parameter_type(airport_at("places.steps.rs", 7))
        .with_step(step_at("I check in at {airport}", "places.steps.rs", 9));

    let r = build_registry(&definitions).unwrap();

    let expressions: Vec<&str> = r.steps.iter().map(|s| s.expression.as_str()).collect();
    assert_eq!(vec!["I fly to {airport}", "I check in at {airport}"], expressions);
    assert_eq!(vec![CustomParameterType::new("airport", "[A-Z]{3}")], r.custom_parameter_types);
    let args = r.steps[0].compiled.match_whole("I fly to OSL").unwrap();
    assert_eq!(Value::from("osl"), args[0].value);
}

#[test]
fn definitions_are_persistent_values() {
    let d0 = Definitions::new();
    let d1 = d0.with_step(step_at("I have {int} cukes", "a.steps.rs", 1));
    assert_eq!(0, d0.steps.len());
    assert_eq!(1, d1.steps.len());
}

#[test]
fn build_registry_rejects_a_parameter_type_declared_twice_listing_both_positions() {
    let definitions = Definitions::new()
        .with_parameter_type(airport_at("places.steps.rs", 7))
        .with_parameter_type(airport_at("flights.steps.rs", 2));

    let Err(RegistryError::DuplicateParameterType(msg)) = build_registry(&definitions) else {
        panic!("expected a duplicate parameter type error");
    };
    assert_eq!(
        "duplicate parameter type {airport} at places.steps.rs:7 and flights.steps.rs:2: \
         a parameter type is declared once for the whole project",
        msg
    );
}

#[test]
fn build_registry_rejects_an_undeclared_parameter_type_naming_the_step_position() {
    let definitions =
        Definitions::new().with_step(step_at("I fly to {airport}", "flights.steps.rs", 3));

    let Err(RegistryError::Expression(msg)) = build_registry(&definitions) else {
        panic!("expected an expression error");
    };
    assert_eq!(
        "Undefined parameter type {airport} in step \"I fly to {airport}\" at flights.steps.rs:3: \
         no step file declares it",
        msg
    );
}

#[test]
fn build_registry_still_rejects_a_duplicate_step_expression() {
    let definitions = Definitions::new()
        .with_step(step_at("I have {int} cukes", "a.steps.rs", 3))
        .with_step(step_at("I have {int} cukes", "b.steps.rs", 9));

    let Err(RegistryError::DuplicateStep(msg)) = build_registry(&definitions) else {
        panic!("expected a duplicate step error");
    };
    assert!(msg.contains("a.steps.rs:3") && msg.contains("b.steps.rs:9"), "{msg}");
}

#[test]
fn define_parameter_type_rejects_a_built_in_name() {
    let Err(error) = define_parameter_type(
        &create_registry(),
        "int",
        r"\d+",
        Rc::new(|g: &[&str]| Value::from(g[0])),
    ) else {
        panic!("expected an error");
    };
    assert_eq!("parameter type {int} redeclares a built-in parameter type", error.to_string());
}

#[test]
fn define_parameter_type_rejects_a_name_already_defined() {
    let parse: ParseFn = Rc::new(|g: &[&str]| Value::from(g[0]));
    let r =
        define_parameter_type(&create_registry(), "airport", "[A-Z]{3}", parse.clone()).unwrap();
    let Err(error) = define_parameter_type(&r, "airport", "[a-z]{3}", parse) else {
        panic!("expected an error");
    };
    assert_eq!(
        "duplicate parameter type {airport}: a parameter type is declared once for the whole project",
        error.to_string()
    );
}
