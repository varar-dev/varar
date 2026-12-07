//! Custom parameter types are ONE registry for the whole project: a type
//! declared in any step file is usable by name in every other, whatever order
//! the files register in. The builder collects declarations and compiles them
//! all in `into_registry`, which is also where a bad set of declarations fails.

use varar::{RegistryError, Steps};
use varar_core::value::Value;

#[derive(Clone, Default)]
struct FlightCtx {
    dest: String,
}

#[derive(Clone, Default)]
struct PlaceCtx;

/// A step file that USES {airport} without declaring it.
fn register_flights(s: &mut Steps<FlightCtx>) {
    s.stimulus("I fly to {airport}", |_ctx: FlightCtx, dest: String| Ok(FlightCtx { dest }));
    s.sensor("The destination code is {word}.", |ctx: FlightCtx, _code: String| Ok(ctx.dest));
}

/// A step file that DECLARES {airport}.
fn register_places(s: &mut Steps<PlaceCtx>) {
    s.param("airport", "[A-Z]{3}", |g: &[&str]| g[0].to_lowercase(), None);
}

#[test]
fn a_type_declared_in_a_later_file_is_usable_by_a_step_registered_earlier() {
    let mut flights = Steps::new();
    register_flights(&mut flights);
    let mut places = flights.with_state();
    register_places(&mut places);

    let registry = places.try_into_registry().expect("the declarations add up");

    // Steps keep registration order, and the parse declared in the later file
    // runs for the step in the earlier one.
    assert_eq!("I fly to {airport}", registry.steps[0].expression);
    let args = registry.steps[0]
        .compiled
        .match_whole("I fly to OSL")
        .expect("a match");
    assert_eq!(Value::from("osl"), args[0].value);
}

#[test]
fn a_type_declared_after_its_use_in_the_same_file_resolves_too() {
    let mut s = Steps::<FlightCtx>::new();
    s.stimulus("I fly to {airport}", |_ctx: FlightCtx, dest: String| Ok(FlightCtx { dest }));
    s.param("airport", "[A-Z]{3}", |g: &[&str]| g[0].to_string(), None);

    assert!(s.try_into_registry().is_ok());
}

#[test]
fn declaring_the_same_name_twice_fails_naming_both_declarations() {
    let mut places = Steps::<PlaceCtx>::new();
    register_places(&mut places);
    let mut flights = places.with_state::<FlightCtx>();
    flights.param("airport", "[a-z]{3}", |g: &[&str]| g[0].to_string(), None);

    let Err(RegistryError::DuplicateParameterType(message)) = flights.try_into_registry() else {
        panic!("expected a duplicate parameter type error");
    };
    assert!(message.contains("duplicate parameter type {airport}"), "{message}");
    assert_eq!(2, message.matches("shared_parameter_types.rs:").count(), "{message}");
    assert!(
        message.ends_with(": a parameter type is declared once for the whole project"),
        "{message}"
    );
}

#[test]
fn redeclaring_a_built_in_name_fails() {
    let mut s = Steps::<PlaceCtx>::new();
    s.param("int", r"\d+", |g: &[&str]| g[0].to_string(), None);

    let Err(RegistryError::DuplicateParameterType(message)) = s.try_into_registry() else {
        panic!("expected a duplicate parameter type error");
    };
    assert!(message.starts_with("parameter type {int} at "), "{message}");
    assert!(message.ends_with(" redeclares a built-in parameter type"), "{message}");
}

#[test]
fn a_type_nobody_declares_fails_naming_the_type_and_the_step() {
    let mut flights = Steps::new();
    register_flights(&mut flights);

    let Err(RegistryError::Expression(message)) = flights.try_into_registry() else {
        panic!("expected an expression error");
    };
    assert!(message.contains("Undefined parameter type {airport}"), "{message}");
    assert!(message.contains("\"I fly to {airport}\""), "{message}");
    assert!(message.contains("shared_parameter_types.rs:"), "{message}");
    assert!(message.ends_with(": no step file declares it"), "{message}");
}

#[test]
#[should_panic(expected = "Undefined parameter type {airport}")]
fn into_registry_panics_with_the_same_message() {
    let mut flights = Steps::new();
    register_flights(&mut flights);
    let _ = flights.into_registry();
}

#[test]
fn a_builder_over_a_built_registry_sees_that_registry_s_types() {
    let mut places = Steps::<PlaceCtx>::new();
    register_places(&mut places);
    let mut flights = Steps::from_registry(places.into_registry());
    register_flights(&mut flights);

    let registry = flights
        .try_into_registry()
        .expect("the declarations add up");
    assert_eq!(2, registry.steps.len());
}
