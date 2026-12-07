//! The built-in parameter types are the reference's (cucumber-expressions
//! 20.2): same names, same regexps, same transforms.

use varar_core::expression::{CompiledExpression, ParameterTypeRegistry};
use varar_core::value::Value;

fn first_arg(expression: &str, text: &str) -> Option<Value> {
    let compiled =
        CompiledExpression::compile(expression, &ParameterTypeRegistry::new()).expect("compiles");
    compiled.match_whole(text).map(|args| args[0].value.clone())
}

#[test]
fn float_and_double_take_every_form_the_reference_regexp_accepts() {
    for (text, expected) in [
        ("3", 3.0),
        ("-2.5", -2.5),
        ("+0.5", 0.5),
        (".25", 0.25),
        ("1E3", 1000.0),
        ("1.5E-1", 0.15),
    ] {
        for name in ["float", "double"] {
            assert_eq!(
                Some(Value::Float(expected)),
                first_arg(&format!("it is {{{name}}}"), &format!("it is {text}")),
                "{{{name}}} on {text}"
            );
        }
    }
}

#[test]
fn float_needs_a_digit_after_the_point() {
    assert_eq!(None, first_arg("it is {float}", "it is 3."));
}

#[test]
fn the_sized_integers_are_integers() {
    for name in ["byte", "short", "long", "biginteger"] {
        assert_eq!(
            Some(Value::Int(-42)),
            first_arg(&format!("it is {{{name}}}"), "it is -42"),
            "{{{name}}}"
        );
    }
}

#[test]
fn bigdecimal_keeps_its_text() {
    assert_eq!(Some(Value::from("1.10")), first_arg("it is {bigdecimal}", "it is 1.10"));
}

#[test]
fn the_anonymous_type_matches_anything() {
    assert_eq!(Some(Value::from("whatever it is")), first_arg("I see {}", "I see whatever it is"));
}

#[test]
fn every_builtin_name_is_taken() {
    let registry = ParameterTypeRegistry::new();
    for name in [
        "int",
        "float",
        "word",
        "string",
        "",
        "double",
        "bigdecimal",
        "byte",
        "short",
        "long",
        "biginteger",
        "emph",
    ] {
        assert!(registry.contains(name), "{{{name}}}");
    }
}
