//! Step registry — port of `registry.ts` / `Registry.java`. Wraps the owned
//! [`crate::expression`] layer. Persistent-value semantics: `add_step` /
//! `define_parameter_type` return a new [`Registry`]; the argument is unchanged.
//!
//! Two layers. [`Definitions`] is what step files *declare* — parameter types
//! and steps as plain data, nothing compiled — and [`build_registry`] turns the
//! whole set into a [`Registry`] at once: every parameter type first, then
//! every step expression against all of them. That is what makes parameter
//! types one project-wide registry: a `{name}` resolves in every step file,
//! whatever order the files registered in. The lower-level [`add_step`] /
//! [`define_parameter_type`] compile eagerly, so with those a type must be
//! defined before the steps that use it.

use crate::comparator::{ComparatorRegistration, is_media_type_pattern};
use crate::error::RegistryError;
use crate::expression::{CompiledExpression, ParameterTypeRegistry};
use crate::handler::Handler;
use crate::step_index::{StepScan, step_scan};
use crate::step_kind::StepKind;
use crate::value::Value;
use std::collections::HashMap;
use std::rc::Rc;

pub use crate::expression::ParseFn;

/// A parameter-type display formatter (the inverse of `parse`): renders a value
/// back in the document's notation. `None` result → fall through to the generic
/// rendering chain.
pub type FormatFn = Rc<dyn Fn(&Value) -> Option<String>>;

/// A custom parameter type as registered by an author — name plus bare pattern
/// source (the string the registry artifact serializes).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CustomParameterType {
    pub name: String,
    pub regexp: String,
}

impl CustomParameterType {
    pub fn new(name: impl Into<String>, regexp: impl Into<String>) -> CustomParameterType {
        CustomParameterType {
            name: name.into(),
            regexp: regexp.into(),
        }
    }
}

/// One registered step: source expression, source location, handler, compiled
/// expression, and role (`kind` may be `None` — the legacy/kindless path).
#[derive(Clone)]
pub struct StepRegistration {
    pub expression: String,
    pub expression_source_file: String,
    pub expression_source_line: usize,
    pub handler: Handler,
    pub compiled: CompiledExpression,
    /// Derived from `compiled` when the step is registered: what the matcher
    /// scans sentences with.
    pub scan: StepScan,
    pub kind: Option<StepKind>,
}

/// The step registry.
#[derive(Clone)]
pub struct Registry {
    pub steps: Vec<Rc<StepRegistration>>,
    pub parameter_types: ParameterTypeRegistry,
    pub custom_parameter_types: Vec<CustomParameterType>,
    pub formats: HashMap<String, FormatFn>,
    /// The project's comparators (ADR 0023), in registration order.
    pub comparators: Vec<ComparatorRegistration>,
}

/// How a `{string}` is written: in double quotes, in single quotes when the
/// text has a double quote and no single one, and with the double quotes
/// escaped when it has both.
pub fn format_string(text: &str) -> String {
    if !text.contains('"') {
        format!("\"{text}\"")
    } else if !text.contains('\'') {
        format!("'{text}'")
    } else {
        format!("\"{}\"", text.replace('"', "\\\""))
    }
}

/// An empty registry with a fresh default parameter-type registry. Seeds the
/// display format for the built-in `{emph}` type (its parameter type itself
/// lives in [`ParameterTypeRegistry::new`]); a mismatch renders the value back
/// in single-asterisk emphasis. Byte-identical to the TS port's `seedBuiltins`.
pub fn create_registry() -> Registry {
    let mut formats: HashMap<String, FormatFn> = HashMap::new();
    formats.insert(
        "emph".to_string(),
        Rc::new(|v: &Value| match v {
            Value::String(s) => Some(format!("*{s}*")),
            _ => None,
        }),
    );
    // The expression library's own types have no formatter; these write a
    // value the way the oath does, so a mismatch on one can be accepted (ADR
    // 0024).
    for name in ["int", "float", "word"] {
        formats.insert(
            name.to_string(),
            Rc::new(|v: &Value| Some(crate::cell_diff::render_cell_value(v))),
        );
    }
    formats.insert(
        "string".to_string(),
        Rc::new(|v: &Value| Some(format_string(&crate::cell_diff::render_cell_value(v)))),
    );
    Registry {
        steps: Vec::new(),
        parameter_types: ParameterTypeRegistry::new(),
        custom_parameter_types: Vec::new(),
        formats,
        comparators: Vec::new(),
    }
}

/// Compiles `expression` against `registry`'s parameter types and appends it,
/// returning a new [`Registry`]. Errors on a duplicate expression or an
/// un-compilable one.
pub fn add_step(
    registry: &Registry,
    expression: &str,
    expression_source_file: &str,
    expression_source_line: usize,
    handler: Handler,
    kind: Option<StepKind>,
) -> Result<Registry, RegistryError> {
    for existing in &registry.steps {
        if existing.expression == expression {
            return Err(RegistryError::DuplicateStep(format!(
                "duplicate step definition for \"{}\" at {}:{} and {}:{}",
                expression,
                existing.expression_source_file,
                existing.expression_source_line,
                expression_source_file,
                expression_source_line
            )));
        }
    }
    let compiled = CompiledExpression::compile(expression, &registry.parameter_types)
        .map_err(|e| RegistryError::Expression(e.message))?;
    let scan = step_scan(&compiled).map_err(|e| RegistryError::Expression(e.to_string()))?;
    let mut steps = registry.steps.clone();
    steps.push(Rc::new(StepRegistration {
        expression: expression.to_string(),
        expression_source_file: expression_source_file.to_string(),
        expression_source_line,
        handler,
        compiled,
        scan,
        kind,
    }));
    Ok(Registry {
        steps,
        parameter_types: registry.parameter_types.clone(),
        custom_parameter_types: registry.custom_parameter_types.clone(),
        formats: registry.formats.clone(),
        comparators: registry.comparators.clone(),
    })
}

/// Registers a custom parameter type and returns a new [`Registry`] recording it.
///
/// Errors when `name` is a built-in's or is already defined in `registry`, in
/// the words [`build_registry`] uses, without the source position this fold
/// does not know. Steps already in `registry` were compiled without the new
/// type; to declare types and steps in any order, use [`build_registry`].
pub fn define_parameter_type(
    registry: &Registry,
    name: &str,
    regexp: &str,
    parse: ParseFn,
) -> Result<Registry, RegistryError> {
    if ParameterTypeRegistry::new().contains(name) {
        return Err(RegistryError::DuplicateParameterType(format!(
            "parameter type {{{name}}} redeclares a built-in parameter type"
        )));
    }
    if registry.parameter_types.contains(name) {
        return Err(RegistryError::DuplicateParameterType(format!(
            "duplicate parameter type {{{name}}}: \
             a parameter type is declared once for the whole project"
        )));
    }
    let mut parameter_types = registry.parameter_types.clone();
    parameter_types.define(name, regexp, parse);
    let mut custom_parameter_types = registry.custom_parameter_types.clone();
    custom_parameter_types.push(CustomParameterType::new(name, regexp));
    Ok(Registry {
        steps: registry.steps.clone(),
        parameter_types,
        custom_parameter_types,
        formats: registry.formats.clone(),
        comparators: registry.comparators.clone(),
    })
}

/// As [`define_parameter_type`], additionally retaining a display `format`.
pub fn define_parameter_type_with_format(
    registry: &Registry,
    name: &str,
    regexp: &str,
    parse: ParseFn,
    format: FormatFn,
) -> Result<Registry, RegistryError> {
    let mut next = define_parameter_type(registry, name, regexp, parse)?;
    next.formats.insert(name.to_string(), format);
    Ok(next)
}

/// A custom parameter type as declared, before any expression is compiled
/// against it. The source position is where it was declared (reported when the
/// name is declared twice).
#[derive(Clone)]
pub struct ParameterTypeDefinition {
    pub name: String,
    pub regexp: String,
    pub parse: ParseFn,
    pub format: Option<FormatFn>,
    pub source_file: String,
    pub source_line: usize,
}

/// A step as declared: its expression is still text, compiled by
/// [`build_registry`] once every parameter type is known.
#[derive(Clone)]
pub struct StepDefinition {
    pub expression: String,
    pub source_file: String,
    pub source_line: usize,
    pub handler: Handler,
    pub kind: Option<StepKind>,
}

/// Everything a project's step files declared, in declaration order. Plain
/// data: adding to it never fails, and nothing is resolved until
/// [`build_registry`].
#[derive(Clone, Default)]
pub struct Definitions {
    pub parameter_types: Vec<ParameterTypeDefinition>,
    pub steps: Vec<StepDefinition>,
    pub comparators: Vec<ComparatorRegistration>,
}

impl Definitions {
    /// No parameter types, no steps.
    pub fn new() -> Definitions {
        Definitions::default()
    }

    /// A new [`Definitions`] that also declares `parameter_type`.
    pub fn with_parameter_type(&self, parameter_type: ParameterTypeDefinition) -> Definitions {
        let mut next = self.clone();
        next.parameter_types.push(parameter_type);
        next
    }

    /// A new [`Definitions`] that also registers `comparator` (ADR 0023).
    pub fn with_comparator(&self, comparator: ComparatorRegistration) -> Definitions {
        let mut next = self.clone();
        next.comparators.push(comparator);
        next
    }

    /// A new [`Definitions`] that also declares `step`.
    pub fn with_step(&self, step: StepDefinition) -> Definitions {
        let mut next = self.clone();
        next.steps.push(step);
        next
    }
}

/// Builds the [`Registry`] for a whole set of [`Definitions`]: all parameter
/// types are defined first, then every step is compiled against all of them, so
/// a step may name a type declared after it (in the same file or a later one).
/// Steps keep their declaration order.
///
/// Errors on a parameter-type name declared twice (or one that takes a
/// built-in's name), a duplicate step expression, or an expression that does
/// not compile — including one naming a parameter type nobody declared; that
/// message carries the step's source position. Parameter-type errors are
/// reported before step errors. The messages are a cross-port contract, pinned
/// word for word by `conformance/registry/cases/`.
pub fn build_registry(definitions: &Definitions) -> Result<Registry, RegistryError> {
    let mut declared: HashMap<&str, &ParameterTypeDefinition> = HashMap::new();
    let mut registry = create_registry();
    let builtins = ParameterTypeRegistry::new();
    for parameter_type in &definitions.parameter_types {
        let name = parameter_type.name.as_str();
        let here = format!("{}:{}", parameter_type.source_file, parameter_type.source_line);
        if let Some(first) = declared.get(name) {
            return Err(RegistryError::DuplicateParameterType(format!(
                "duplicate parameter type {{{name}}} at {}:{} and {here}: \
                 a parameter type is declared once for the whole project",
                first.source_file, first.source_line
            )));
        }
        if builtins.contains(name) {
            return Err(RegistryError::DuplicateParameterType(format!(
                "parameter type {{{name}}} at {here} redeclares a built-in parameter type"
            )));
        }
        declared.insert(name, parameter_type);
        registry = match &parameter_type.format {
            Some(format) => define_parameter_type_with_format(
                &registry,
                name,
                &parameter_type.regexp,
                parameter_type.parse.clone(),
                format.clone(),
            )?,
            None => define_parameter_type(
                &registry,
                name,
                &parameter_type.regexp,
                parameter_type.parse.clone(),
            )?,
        };
    }
    // A media type has one comparator for the whole project too (ADR 0023).
    let mut registered: HashMap<&str, &ComparatorRegistration> = HashMap::new();
    for comparator in &definitions.comparators {
        let media_type = comparator.media_type.as_str();
        let here = format!("{}:{}", comparator.source_file, comparator.source_line);
        if !is_media_type_pattern(media_type) {
            return Err(RegistryError::Comparator(format!(
                "comparator for \"{media_type}\" at {here}: a comparator is registered \
                 for a media type (image/png) or a whole type (image/*)"
            )));
        }
        if let Some(first) = registered.get(media_type) {
            return Err(RegistryError::Comparator(format!(
                "duplicate comparator for {media_type} at {}:{} and {here}: \
                 a media type has one comparator for the whole project",
                first.source_file, first.source_line
            )));
        }
        registered.insert(media_type, comparator);
    }
    registry.comparators = definitions.comparators.clone();
    for step in &definitions.steps {
        registry = add_step(
            &registry,
            &step.expression,
            &step.source_file,
            step.source_line,
            step.handler.clone(),
            step.kind,
        )
        .map_err(|error| match error {
            RegistryError::Expression(message) => {
                // The one expression error a project fixes somewhere else: by
                // declaring the type, in any step file.
                let hint = if message.starts_with("Undefined parameter type ") {
                    ": no step file declares it"
                } else {
                    ""
                };
                RegistryError::Expression(format!(
                    "{message} in step \"{}\" at {}:{}{hint}",
                    step.expression, step.source_file, step.source_line
                ))
            }
            other => other,
        })?;
    }
    Ok(registry)
}
