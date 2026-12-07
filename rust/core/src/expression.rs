//! Cucumber-expression matching — the owned layer over the `cucumber-expressions`
//! crate's grammar parser. Replaces `io.cucumber.cucumberexpressions`. We take the
//! crate's AST parser (the escape-rule-dense part) and own the small, corpus-pinned
//! rest: regex generation with one named group per parameter, built-in + custom
//! parameter types, argument extraction, and `parameter_type_names`.
//!
//! Deviation from the `cucumber-expressions` 20.x line every other port pins
//! (recorded in ADR 0006, `doc/adr/0006-rust-port.md`): there is no official
//! Rust port, so this crate hand-writes the regex generation. The built-ins are
//! the reference's own — `{int}`, `{float}`, `{word}`, `{string}`, the
//! anonymous `{}`, `{double}`, `{bigdecimal}`, `{byte}`, `{short}`, `{long}`
//! and `{biginteger}` — with its 20.2 regexps (lookahead-free since 20.2, so
//! the `regex` crate takes them as they are) and its transforms, plus Varar's
//! `{emph}`. The `builtin-name-*` cases in `conformance/registry/cases` pin the set.

use crate::value::Value;
use cucumber_expressions::Expression;
use cucumber_expressions::ast::SingleExpression;
use regex::Regex;
use std::rc::Rc;

/// A parameter-type transform. Receives the type's regexp **capture groups** in
/// order (a group that did not participate arrives as `""` — the closest
/// `&[&str]` can come to Java's `null`/Python's `None`); a regexp with no
/// groups of its own receives the whole matched text as the single element.
/// Mirrors Java's `CaptureGroupTransformer` / Python's `parse(*groups)`.
pub type ParseFn = Rc<dyn Fn(&[&str]) -> Value>;

/// One captured argument of a whole-string match.
#[derive(Clone, Debug, PartialEq)]
pub struct Argument {
    /// The transformed value.
    pub value: Value,
    /// The parameter-type name (the `formats` lookup key).
    pub parameter_type_name: String,
    /// The captured group's byte offsets within the matched text (`None` if the
    /// group did not participate).
    pub group: Option<(usize, usize)>,
}

/// Registry of parameter types (built-ins + author-defined custom types).
#[derive(Clone)]
pub struct ParameterTypeRegistry {
    types: Vec<ParameterTypeDef>,
}

#[derive(Clone)]
struct ParameterTypeDef {
    name: String,
    regexp_source: String,
    transform: Transform,
}

#[derive(Clone)]
enum Transform {
    Int,
    Float,
    Word,
    QuotedString,
    Custom(ParseFn),
}

// Built-in regexps, mirroring cucumber-expressions 20.0.0 (via the crate's own
// expansion). Each is wrapped in one named group per parameter at compile time.
const INT_RE: &str = r"(?:-?\d+)|(?:\d+)";
const FLOAT_RE: &str = r"[-+]?(?:\d+(?:\.\d+)?|\.\d+)(?:[E][+-]?\d+)?";
const ANONYMOUS_RE: &str = r".*";
const WORD_RE: &str = r"[^\s]+";
const STRING_RE: &str = r#""[^"\\]*(?:\\.[^"\\]*)*"|'[^'\\]*(?:\\.[^'\\]*)*'"#;
// Markdown emphasis, the built-in `{emph}` type. Six alternation branches,
// longest-delimiter-first (so `**x**` isn't half-eaten by the `*` branch); each
// branch captures the inner text in its own group, so only the outermost
// delimiter pair is stripped (`**_x_**` → `_x_`). Byte-identical to the TS port's
// `EMPH_REGEXP`. The transform ([`emph_transform`]) returns the first
// participating group.
const EMPH_RE: &str =
    r"\*\*\*([^*]+)\*\*\*|___([^_]+)___|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*|_([^_]+)_";

/// The `{emph}` transform: exactly one of the six branches matches, so the inner
/// text is the first non-empty capture group. Non-participating groups arrive as
/// `""` (see [`ParseFn`]).
fn emph_transform() -> ParseFn {
    Rc::new(|groups: &[&str]| {
        let inner = groups.iter().copied().find(|g| !g.is_empty()).unwrap_or("");
        Value::String(inner.to_string())
    })
}

impl ParameterTypeRegistry {
    /// A fresh registry with the reference's built-in types — integers
    /// (`{int}`, `{byte}`, `{short}`, `{long}`, `{biginteger}`), numbers with a
    /// fraction (`{float}`, `{double}`), `{bigdecimal}` (kept as text, as the
    /// reference does), `{word}`, `{string}`, the anonymous `{}` — and Varar's
    /// `{emph}`.
    pub fn new() -> ParameterTypeRegistry {
        let builtin = |name: &str, regexp_source: &str, transform: Transform| ParameterTypeDef {
            name: name.to_string(),
            regexp_source: regexp_source.to_string(),
            transform,
        };
        ParameterTypeRegistry {
            types: vec![
                builtin("int", INT_RE, Transform::Int),
                builtin("float", FLOAT_RE, Transform::Float),
                builtin("word", WORD_RE, Transform::Word),
                builtin("string", STRING_RE, Transform::QuotedString),
                builtin("", ANONYMOUS_RE, Transform::Word),
                builtin("double", FLOAT_RE, Transform::Float),
                builtin("bigdecimal", FLOAT_RE, Transform::Word),
                builtin("byte", INT_RE, Transform::Int),
                builtin("short", INT_RE, Transform::Int),
                builtin("long", INT_RE, Transform::Int),
                builtin("biginteger", INT_RE, Transform::Int),
                builtin("emph", EMPH_RE, Transform::Custom(emph_transform())),
            ],
        }
    }

    /// Registers a custom parameter type `name` with a bare regexp source and a
    /// transform.
    pub fn define(&mut self, name: &str, regexp_source: &str, parse: ParseFn) {
        self.types.push(ParameterTypeDef {
            name: name.to_string(),
            regexp_source: regexp_source.to_string(),
            transform: Transform::Custom(parse),
        });
    }

    /// Whether a parameter type called `name` exists (built-in or custom).
    pub fn contains(&self, name: &str) -> bool {
        self.lookup(name).is_some()
    }

    fn lookup(&self, name: &str) -> Option<&ParameterTypeDef> {
        self.types.iter().find(|t| t.name == name)
    }
}

impl Default for ParameterTypeRegistry {
    fn default() -> Self {
        Self::new()
    }
}

/// An expression failed to compile.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExpressionError {
    pub message: String,
}

/// A compiled cucumber expression.
#[derive(Clone)]
pub struct CompiledExpression {
    source: String,
    regexp_source: String,
    anchored: Regex,
    params: Vec<ParamRef>,
}

#[derive(Clone)]
struct ParamRef {
    group_name: String,
    type_name: String,
    transform: Transform,
    /// Numeric indices of the capture groups the author wrote INSIDE this
    /// parameter's own regexp (empty for group-free patterns and built-ins).
    /// These are what a custom transform receives, matching Java/Python.
    inner_groups: Vec<usize>,
}

impl CompiledExpression {
    /// Compiles `source` against `types`. Errors on an undefined parameter type
    /// or an un-compilable pattern.
    pub fn compile(
        source: &str,
        types: &ParameterTypeRegistry,
    ) -> Result<CompiledExpression, ExpressionError> {
        let parsed = Expression::parse(source).map_err(|e| ExpressionError {
            message: format!("failed to parse cucumber expression: {e}"),
        })?;

        let mut regex_str = String::from("^");
        let mut params = Vec::new();
        for se in &parsed.0 {
            match se {
                SingleExpression::Text(input) => regex_str.push_str(&escape_text(input.fragment())),
                SingleExpression::Whitespaces(input) => {
                    regex_str.push_str(&regex::escape(input.fragment()))
                }
                SingleExpression::Parameter(p) => {
                    let name = *p.input.fragment();
                    let def = types.lookup(name).ok_or_else(|| ExpressionError {
                        message: format!("Undefined parameter type {{{name}}}"),
                    })?;
                    let group = format!("__p{}", params.len());
                    regex_str.push_str(&format!("(?P<{group}>{})", def.regexp_source));
                    params.push(ParamRef {
                        group_name: group,
                        type_name: name.to_string(),
                        transform: def.transform.clone(),
                        inner_groups: Vec::new(), // filled in below, once compiled
                    });
                }
                SingleExpression::Optional(opt) => {
                    regex_str.push_str("(?:");
                    regex_str.push_str(&escape_text(opt.0.fragment()));
                    regex_str.push_str(")?");
                }
                SingleExpression::Alternation(alt) => regex_str.push_str(&alternation_regex(alt)),
            }
        }
        regex_str.push('$');

        let anchored = Regex::new(&regex_str).map_err(|e| ExpressionError {
            message: format!("failed to compile expression regex: {e}"),
        })?;

        // Locate each author-written capture group inside its parameter. Every
        // construct WE generate is non-capturing (the `__pN` named groups
        // aside), so any group between `__pN` and `__p{N+1}` in paren order was
        // written inside parameter N's own regexp — those are the groups its
        // custom transform receives (Java/Python parity).
        let names: Vec<Option<&str>> = anchored.capture_names().collect();
        let param_positions: Vec<usize> = params
            .iter()
            .map(|p| {
                names
                    .iter()
                    .position(|n| *n == Some(p.group_name.as_str()))
                    .expect("named parameter group exists")
            })
            .collect();
        for (n, param) in params.iter_mut().enumerate() {
            let start = param_positions[n] + 1;
            let end = param_positions.get(n + 1).copied().unwrap_or(names.len());
            param.inner_groups = (start..end).collect();
        }

        Ok(CompiledExpression {
            source: source.to_string(),
            regexp_source: regex_str,
            anchored,
            params,
        })
    }

    /// The original expression text.
    pub fn source(&self) -> &str {
        &self.source
    }

    /// The anchored regex source (`^...$`), what the matcher strips to scan.
    pub fn regexp_source(&self) -> &str {
        &self.regexp_source
    }

    /// Matches the *entire* `text`, returning the typed arguments. `None` when
    /// `text` is not a whole match.
    pub fn match_whole(&self, text: &str) -> Option<Vec<Argument>> {
        let caps = self.anchored.captures(text)?;
        let mut args = Vec::with_capacity(self.params.len());
        for p in &self.params {
            match caps.name(&p.group_name) {
                Some(m) => {
                    let value = match &p.transform {
                        // A custom transform receives its regexp's own capture
                        // groups (non-participating → ""); with no groups, the
                        // whole match is the single element. See [`ParseFn`].
                        Transform::Custom(f) if !p.inner_groups.is_empty() => {
                            let groups: Vec<&str> = p
                                .inner_groups
                                .iter()
                                .map(|&i| caps.get(i).map_or("", |g| g.as_str()))
                                .collect();
                            f(&groups)
                        }
                        other => apply_transform(other, m.as_str()),
                    };
                    args.push(Argument {
                        value,
                        parameter_type_name: p.type_name.clone(),
                        group: Some((m.start(), m.end())),
                    })
                }
                None => args.push(Argument {
                    value: Value::Null,
                    parameter_type_name: p.type_name.clone(),
                    group: None,
                }),
            }
        }
        Some(args)
    }
}

fn apply_transform(transform: &Transform, text: &str) -> Value {
    match transform {
        Transform::Int => text.parse::<i64>().map_or(Value::Null, Value::Int),
        Transform::Float => text.parse::<f64>().map_or(Value::Null, Value::Float),
        Transform::Word => Value::String(text.to_string()),
        Transform::QuotedString => Value::String(dequote(text)),
        Transform::Custom(f) => f(&[text]),
    }
}

/// Strips a `{string}` token's surrounding quotes and unescapes `\X` → `X`.
fn dequote(s: &str) -> String {
    let chars: Vec<char> = s.chars().collect();
    if chars.len() < 2 {
        return s.to_string();
    }
    let inner = &chars[1..chars.len() - 1];
    let mut out = String::new();
    let mut i = 0;
    while i < inner.len() {
        if inner[i] == '\\' && i + 1 < inner.len() {
            out.push(inner[i + 1]);
            i += 2;
        } else {
            out.push(inner[i]);
            i += 1;
        }
    }
    out
}

/// Unescapes cucumber `\X` sequences in expression text, then regex-escapes so the
/// literal text matches verbatim.
fn escape_text(raw: &str) -> String {
    regex::escape(&unescape(raw))
}

/// Resolves cucumber `\X` sequences in expression text: the literal a sentence
/// must contain.
pub(crate) fn unescape(raw: &str) -> String {
    let mut unescaped = String::new();
    let mut chars = raw.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            if let Some(n) = chars.next() {
                unescaped.push(n);
            }
        } else {
            unescaped.push(c);
        }
    }
    unescaped
}

fn alternation_regex(
    alt: &cucumber_expressions::ast::Alternation<cucumber_expressions::ast::Spanned<'_>>,
) -> String {
    use cucumber_expressions::ast::Alternative;
    let mut branches = Vec::new();
    for single in alt.0.iter() {
        let mut branch = String::new();
        for alternative in single {
            match alternative {
                Alternative::Text(t) => branch.push_str(&escape_text(t.fragment())),
                Alternative::Optional(o) => {
                    branch.push_str("(?:");
                    branch.push_str(&escape_text(o.0.fragment()));
                    branch.push_str(")?");
                }
            }
        }
        branches.push(branch);
    }
    format!("(?:{})", branches.join("|"))
}

/// Parameter-type names in source order, read from the parsed AST (escaped
/// braces `\{...\}` are literal text, not parameters).
pub fn parameter_type_names(source: &str) -> Vec<String> {
    let Ok(parsed) = Expression::parse(source) else {
        return Vec::new();
    };
    parsed
        .0
        .iter()
        .filter_map(|se| match se {
            SingleExpression::Parameter(p) => Some((*p.input.fragment()).to_string()),
            _ => None,
        })
        .collect()
}
