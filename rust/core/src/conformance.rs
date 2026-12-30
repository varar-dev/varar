//! Projects pipeline output into the plain [`Value`] wire artifacts the
//! conformance goldens pin — port of `conformance.ts` / `Conformance.java`.
//! Covers all four projections (var-doc, registry, plan, trace).

use crate::ast::{
    Attachment, Block, Blockquote, Comment, Doc, Example, Fence, Heading, Image, ListItem,
    Paragraph, Row, SegmentOffset, Table, TagComment, TagTarget, ThematicBreak,
};
use crate::diagnostics::{Diagnostic, DiagnosticLevels, Severity};
use crate::error::{StepError, StepFailure};
use crate::execute::{ExecutePorts, StepObservation, StepOutcome, collect_examples};
use crate::plan::{ExecutionPlan, PlannedExample, PlannedImage, PlannedStep, plan_with_levels};
use crate::reference::OathWorkspace;
use crate::registry::Registry;
use crate::release::RunContext;
use crate::span::Span;
use crate::value::Value;
use std::any::Any;
use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap};
use std::rc::Rc;

pub use crate::expression::parameter_type_names;

/// All four projected wire artifacts for one bundle.
pub struct BundleArtifacts {
    pub doc: Value,
    pub registry: Value,
    pub plan: Value,
    pub trace: Value,
}

fn obj(pairs: Vec<(&str, Value)>) -> Value {
    let mut m = BTreeMap::new();
    for (k, v) in pairs {
        m.insert(k.to_string(), v);
    }
    Value::Map(m)
}

fn vint(n: usize) -> Value {
    Value::Int(n as i64)
}

// -----------------------------------------------------------------------------
// var-doc projection
// -----------------------------------------------------------------------------

/// Projects a parsed [`Doc`] to the var-doc wire artifact.
pub fn to_doc_artifact(doc: &Doc) -> Value {
    obj(vec![
        ("path", Value::from(doc.path.as_str())),
        ("examples", Value::List(doc.examples.iter().map(example).collect())),
        ("orphanAttachments", Value::List(doc.orphan_attachments.iter().map(attachment).collect())),
        ("headings", Value::List(doc.headings.iter().map(heading).collect())),
        // The tag comments and what each tags (ADR 0020). Pinned so a port that
        // parses comments but attaches tags differently goes red.
        ("tagComments", Value::List(doc.tag_comments.iter().map(tag_comment).collect())),
    ])
}

fn span(s: Span) -> Value {
    obj(vec![
        ("startOffset", vint(s.start_offset)),
        ("endOffset", vint(s.end_offset)),
        ("startLine", vint(s.start_line)),
        ("startCol", vint(s.start_col)),
        ("endLine", vint(s.end_line)),
        ("endCol", vint(s.end_col)),
    ])
}

fn segment_offset(o: &SegmentOffset) -> Value {
    obj(vec![
        ("textOffset", vint(o.text_offset)),
        ("sourceOffset", vint(o.source_offset)),
    ])
}

fn segment_map(map: &[SegmentOffset]) -> Value {
    Value::List(map.iter().map(segment_offset).collect())
}

fn row(r: &Row) -> Value {
    obj(vec![
        ("cells", Value::List(r.cells.iter().map(|c| Value::from(c.as_str())).collect())),
        ("cellSpans", Value::List(r.cell_spans.iter().map(|s| span(*s)).collect())),
        ("span", span(r.span)),
    ])
}

fn table(t: &Table) -> Value {
    obj(vec![
        ("kind", Value::from("table")),
        ("span", span(t.span)),
        ("header", row(&t.header)),
        ("rows", Value::List(t.rows.iter().map(row).collect())),
    ])
}

fn fence(f: &Fence) -> Value {
    obj(vec![
        ("kind", Value::from("fence")),
        ("span", span(f.span)),
        ("info", Value::from(f.info.as_str())),
        ("body", Value::from(f.body.as_str())),
        ("bodySpan", span(f.body_span)),
    ])
}

fn heading(h: &Heading) -> Value {
    obj(vec![
        ("kind", Value::from("heading")),
        ("level", vint(h.level)),
        ("text", Value::from(h.text.as_str())),
        ("span", span(h.span)),
    ])
}

fn paragraph(p: &Paragraph) -> Value {
    obj(vec![
        ("kind", Value::from("paragraph")),
        ("text", Value::from(p.text.as_str())),
        ("span", span(p.span)),
        ("segmentMap", segment_map(&p.segment_map)),
    ])
}

fn list_item(l: &ListItem) -> Value {
    obj(vec![
        ("kind", Value::from("list_item")),
        ("text", Value::from(l.text.as_str())),
        ("span", span(l.span)),
        ("segmentMap", segment_map(&l.segment_map)),
        ("ordered", Value::Bool(l.ordered)),
        ("markerSpan", span(l.marker_span)),
    ])
}

fn blockquote(b: &Blockquote) -> Value {
    obj(vec![
        ("kind", Value::from("blockquote")),
        ("text", Value::from(b.text.as_str())),
        ("span", span(b.span)),
        ("segmentMap", segment_map(&b.segment_map)),
    ])
}

fn thematic_break(t: &ThematicBreak) -> Value {
    obj(vec![
        ("kind", Value::from("thematic_break")),
        ("span", span(t.span)),
    ])
}

fn comment(c: &Comment) -> Value {
    obj(vec![
        ("kind", Value::from("comment")),
        ("text", Value::from(c.text.as_str())),
        ("span", span(c.span)),
    ])
}

fn strings(list: &[String]) -> Value {
    Value::List(list.iter().map(|s| Value::from(s.as_str())).collect())
}

fn tag_comment(c: &TagComment) -> Value {
    let mut pairs = vec![
        ("tags", strings(&c.tags)),
        ("span", span(c.span)),
        ("target", Value::from(c.target.as_str())),
    ];
    if let TagTarget::Example(i) = c.target {
        pairs.push(("example", vint(i)));
    }
    obj(pairs)
}

fn block(b: &Block) -> Value {
    match b {
        Block::Heading(h) => heading(h),
        Block::Paragraph(p) => paragraph(p),
        Block::ListItem(l) => list_item(l),
        Block::Blockquote(b) => blockquote(b),
        Block::Table(t) => table(t),
        Block::Fence(f) => fence(f),
        Block::Image(i) => image(i),
        Block::ThematicBreak(t) => thematic_break(t),
        Block::Comment(c) => comment(c),
    }
}

fn attachment(tf: &Attachment) -> Value {
    match tf {
        Attachment::Table(t) => table(t),
        Attachment::Fence(f) => fence(f),
        Attachment::Image(i) => image(i),
    }
}

fn image(i: &Image) -> Value {
    let mut pairs = vec![
        ("kind", Value::from("image")),
        ("span", span(i.span)),
        ("alt", Value::from(i.alt.as_str())),
        ("target", Value::from(i.target.as_str())),
        ("targetSpan", span(i.target_span)),
    ];
    if let Some(title) = &i.title {
        pairs.push(("title", Value::from(title.as_str())));
    }
    obj(pairs)
}

/// The planned image without its comparator, which is a function.
fn planned_image(i: &PlannedImage) -> Value {
    let mut pairs = vec![
        ("target", Value::from(i.target.as_str())),
        ("alt", Value::from(i.alt.as_str())),
        ("span", span(i.span)),
    ];
    if let Some(path) = &i.path {
        pairs.push(("path", Value::from(path.as_str())));
    }
    if let Some(media_type) = &i.media_type {
        pairs.push(("mediaType", Value::from(media_type.as_str())));
    }
    if let Some(title) = &i.title {
        pairs.push(("title", Value::from(title.as_str())));
    }
    obj(pairs)
}

fn example(e: &Example) -> Value {
    obj(vec![
        (
            "scopeStack",
            Value::List(
                e.scope_stack
                    .iter()
                    .map(|s| Value::from(s.as_str()))
                    .collect(),
            ),
        ),
        ("span", span(e.span)),
        ("body", Value::List(e.body.iter().map(block).collect())),
        ("precededByDelimiter", Value::Bool(e.preceded_by_delimiter)),
        ("tags", strings(&e.tags)),
    ])
}

// -----------------------------------------------------------------------------
// registry projection
// -----------------------------------------------------------------------------

/// Projects a [`Registry`] to the registry wire artifact.
pub fn to_registry_artifact(registry: &Registry) -> Value {
    let steps: Vec<Value> = registry
        .steps
        .iter()
        .map(|s| {
            obj(vec![
                ("expression", Value::from(s.expression.as_str())),
                (
                    "parameterTypeNames",
                    Value::List(
                        parameter_type_names(&s.expression)
                            .into_iter()
                            .map(Value::from)
                            .collect(),
                    ),
                ),
            ])
        })
        .collect();
    let parameter_types: Vec<Value> = registry
        .custom_parameter_types
        .iter()
        .map(|p| {
            obj(vec![
                ("name", Value::from(p.name.as_str())),
                ("regexp", Value::from(p.regexp.as_str())),
            ])
        })
        .collect();
    let mut pairs = vec![
        ("steps", Value::List(steps)),
        ("parameterTypes", Value::List(parameter_types)),
    ];
    // The media types a comparator is registered for (ADR 0023), sorted.
    // Absent when the bundle registers none.
    if !registry.comparators.is_empty() {
        let mut media_types: Vec<&str> = registry
            .comparators
            .iter()
            .map(|c| c.media_type.as_str())
            .collect();
        media_types.sort_unstable();
        pairs
            .push(("comparators", Value::List(media_types.into_iter().map(Value::from).collect())));
    }
    obj(pairs)
}

// -----------------------------------------------------------------------------
// plan projection
// -----------------------------------------------------------------------------

/// Projects an [`ExecutionPlan`] to the plan wire artifact.
pub fn to_plan_artifact(plan: &ExecutionPlan) -> Value {
    let source = &plan.doc.source;
    obj(vec![
        (
            "examples",
            Value::List(
                plan.examples
                    .iter()
                    .map(|ex| planned_example(source, ex))
                    .collect(),
            ),
        ),
        ("diagnostics", Value::List(plan.diagnostics.iter().map(diagnostic).collect())),
    ])
}

fn planned_example(source: &str, ex: &PlannedExample) -> Value {
    let mut pairs = vec![
        ("name", Value::from(ex.name.as_str())),
        ("key", Value::from(ex.key.as_str())),
        (
            "scopeStack",
            Value::List(
                ex.scope_stack
                    .iter()
                    .map(|s| Value::from(s.as_str()))
                    .collect(),
            ),
        ),
        ("span", span(ex.span)),
        ("tags", strings(&ex.tags)),
        ("expectedOutcome", Value::from(ex.expected_outcome.as_deref().unwrap_or("pass"))),
    ];
    if let Some(msg) = &ex.expected_error_message {
        pairs.push(("expectedErrorMessage", Value::from(msg.as_str())));
    }
    pairs.push(("steps", Value::List(ex.steps.iter().map(|s| planned_step(source, s)).collect())));
    obj(pairs)
}

fn planned_step(_source: &str, step: &PlannedStep) -> Value {
    let param_names = parameter_type_names(&step.step_def.expression);
    let args: Vec<Value> = step
        .param_texts
        .iter()
        .enumerate()
        .map(|(i, text)| {
            obj(vec![
                ("value", Value::from(text.as_str())),
                (
                    "parameterType",
                    param_names
                        .get(i)
                        .map_or(Value::Null, |n| Value::from(n.as_str())),
                ),
            ])
        })
        .collect();

    let mut pairs = vec![
        ("text", Value::from(step.text.as_str())),
        ("matchSpan", span(step.match_span)),
        ("paramSpans", Value::List(step.param_spans.iter().map(|s| span(*s)).collect())),
        ("matchedExpression", Value::from(step.step_def.expression.as_str())),
        ("args", Value::List(args)),
    ];
    // Present only on a step a reference block spliced in from another oath
    // (ADR 0016): the document its spans belong to.
    if let Some(p) = &step.doc_path {
        pairs.push(("docPath", Value::from(p.as_str())));
    }
    if let Some(t) = &step.data_table {
        pairs.push(("dataTable", table(t)));
    }
    if let Some(f) = &step.doc_string {
        pairs.push(("docString", doc_string(f)));
    }
    if let Some(i) = &step.image {
        pairs.push(("image", planned_image(i)));
    }
    obj(pairs)
}

fn doc_string(f: &Fence) -> Value {
    obj(vec![
        ("content", Value::from(f.body.as_str())),
        ("contentType", Value::from(f.info.as_str())),
        ("span", span(f.body_span)),
    ])
}

fn diagnostic(d: &Diagnostic) -> Value {
    obj(vec![
        ("code", Value::from(d.code.as_str())),
        ("severity", Value::from(severity(d.severity))),
        ("span", span(d.span)),
    ])
}

fn severity(s: Severity) -> &'static str {
    match s {
        Severity::Error => "error",
        Severity::Warning => "warning",
        Severity::Info => "info",
    }
}

// -----------------------------------------------------------------------------
// trace projection
// -----------------------------------------------------------------------------

/// Projects a caught step failure to the `FailureArtifact` wire shape. `None`
/// error falls through to `"thrown"`.
pub fn to_failure_artifact(failure: Option<&StepFailure>, match_span: Span) -> Value {
    let line = match_span.start_line;
    let anchor_span = match failure {
        Some(f) => crate::failure_anchor::anchor(&f.error, match_span),
        None => match_span,
    };
    let anchor = span(anchor_span);

    let err = failure.map(|f| &f.error);
    match err {
        Some(StepError::CellMismatch(cells)) => {
            let failing: Vec<Value> = cells.iter().map(failure_cell).collect();
            obj(vec![
                ("kind", Value::from("cell-mismatch")),
                ("line", vint(line)),
                ("anchor", anchor),
                ("message", Value::from(err.unwrap().message().as_str())),
                ("cells", Value::List(failing)),
            ])
        }
        Some(e @ StepError::ReturnShape(_)) => {
            kind_line_anchor("return-shape", line, anchor, Some(e.message()))
        }
        Some(e @ StepError::Comparator(_)) => {
            kind_line_anchor("comparator", line, anchor, Some(e.message()))
        }
        Some(e @ StepError::UnexpectedPass) => {
            kind_line_anchor("unexpected-pass", line, anchor, Some(e.message()))
        }
        _ => kind_line_anchor("thrown", line, anchor, None),
    }
}

fn failure_cell(c: &crate::cell_diff::CellMismatch) -> Value {
    let mut pairs = vec![
        ("label", Value::from(c.label.as_str())),
        ("expected", Value::from(c.expected.text.as_str())),
        ("actual", Value::from(c.actual.text.as_str())),
        ("span", span(c.span)),
    ];
    // What the oath would have to say for the cell to pass (ADR 0024).
    if let Some(replacement) = &c.replacement {
        pairs.push(("replacement", Value::from(replacement.as_str())));
    }
    // As in the run result (ADR 0023): the media type when the actual side is
    // a file, and how the two sides differ.
    let wire = crate::failure::cell_failure(c);
    if let Some(media_type) = &wire.media_type {
        pairs.push(("mediaType", Value::from(media_type.as_str())));
    }
    if let Some(difference) = &wire.difference {
        let mut fields = vec![("summary", Value::from(difference.summary.as_str()))];
        if let Some(path) = &difference.path {
            fields.push(("path", Value::from(path.as_str())));
        }
        if let Some(media_type) = &difference.media_type {
            fields.push(("mediaType", Value::from(media_type.as_str())));
        }
        pairs.push(("difference", obj(fields)));
    }
    obj(pairs)
}

fn kind_line_anchor(kind: &str, line: usize, anchor: Value, message: Option<String>) -> Value {
    let mut fields = vec![
        ("kind", Value::from(kind)),
        ("line", vint(line)),
        ("anchor", anchor),
    ];
    if let Some(m) = message {
        fields.push(("message", Value::from(m.as_str())));
    }
    obj(fields)
}

/// Recovers the cross-language-shared step-file stem (strip the last extension),
/// e.g. `numerals.steps.rs` → `numerals.steps`.
fn file_stem(path: &str) -> String {
    let base = path.rsplit(['/', '\\']).next().unwrap_or(path);
    match base.rfind('.') {
        Some(dot) if dot > 0 => base[..dot].to_string(),
        _ => base.to_string(),
    }
}

/// Runs one bundle end-to-end: plan, execute (recording observations), and
/// project all four wire artifacts. Port of `runConformance`.
pub fn run_conformance(
    doc: &Doc,
    registry: &Registry,
    // Maps a step file (as its registrations name it) to its fresh state, given
    // the example's run context. Each state is released by dropping it (ADR 0021).
    context_factory: &dyn Fn(&str, &RunContext) -> Rc<dyn Any>,
    // The other oaths in the bundle, for a bundle whose oath references them
    // (ADR 0016). A single-document bundle passes `&empty_workspace()`.
    workspace: &OathWorkspace,
) -> BundleArtifacts {
    run_conformance_with_levels(
        doc,
        registry,
        context_factory,
        workspace,
        &DiagnosticLevels::default(),
    )
}

/// As [`run_conformance`], for a bundle that has a `diagnostics.json`: the
/// level of each configurable diagnostic, as varar.config.json's `diagnostics`
/// gives it.
pub fn run_conformance_with_levels(
    doc: &Doc,
    registry: &Registry,
    context_factory: &dyn Fn(&str, &RunContext) -> Rc<dyn Any>,
    workspace: &OathWorkspace,
    levels: &DiagnosticLevels,
) -> BundleArtifacts {
    let execution = plan_with_levels(doc, registry, workspace, levels);

    let observed: Rc<RefCell<HashMap<usize, Vec<StepObservation>>>> =
        Rc::new(RefCell::new(HashMap::new()));
    let observed_writer = observed.clone();
    let ports = ExecutePorts {
        reporter: Box::new(|_| {}),
        group: None,
        create_context: Some(Box::new(context_factory)),
        release_context: None,
        observer: Some(Box::new(move |o: StepObservation| {
            observed_writer
                .borrow_mut()
                .entry(o.example_index)
                .or_default()
                .push(o);
        })),
        resolve_image: None,
    };

    let queue = collect_examples(&execution, &ports);
    let mut trace_examples = Vec::with_capacity(queue.len());
    for (k, queued) in queue.iter().enumerate() {
        let result = queued.run();
        let outcome = if result.is_err() { "fail" } else { "pass" };
        let released = result.err().map(|f| f.release_failures).unwrap_or_default();

        let planned = &execution.examples[k];
        let empty = Vec::new();
        let obs_map = observed.borrow();
        let obs = obs_map.get(&k).unwrap_or(&empty);

        let mut steps = Vec::with_capacity(planned.steps.len());
        for (i, step) in planned.steps.iter().enumerate() {
            let ordinal = i + 1;
            // Prefer the first "fail" observation for this ordinal; else the last.
            let mut chosen: Option<&StepObservation> = None;
            for o in obs {
                if o.ordinal != ordinal {
                    continue;
                }
                chosen = Some(o);
                if o.outcome == StepOutcome::Fail {
                    break;
                }
            }
            let step_outcome = chosen.map_or("skipped", |o| o.outcome.as_str());

            let context_key = obj(vec![
                ("exampleName", Value::from(queued.name.as_str())),
                (
                    "stepFile",
                    Value::from(file_stem(&step.step_def.expression_source_file).as_str()),
                ),
            ]);
            let mut step_pairs = vec![
                ("exampleName", Value::from(queued.name.as_str())),
                ("ordinal", vint(ordinal)),
                ("stepText", Value::from(step.text.as_str())),
                ("matchedExpression", Value::from(step.step_def.expression.as_str())),
                ("contextKey", context_key),
                ("outcome", Value::from(step_outcome)),
            ];
            if step_outcome == "fail" {
                let failure = chosen.and_then(|o| o.error.as_ref());
                step_pairs.push(("failure", to_failure_artifact(failure, step.match_span)));
            }
            steps.push(obj(step_pairs));
        }

        let mut example_pairs = vec![
            ("name", Value::from(queued.name.as_str())),
            ("outcome", Value::from(outcome)),
            ("steps", Value::List(steps)),
        ];
        // Errors raised while releasing the example's state (ADR 0021), absent
        // when there were none. A release error has no step, so its line is the
        // example's first line in this oath — a step a reference block spliced
        // in has its line in another document. Unlike a step's `thrown`, the
        // message IS pinned: it is how the trace tells which release failed.
        if !released.is_empty() {
            let first_line = planned
                .steps
                .iter()
                .find(|s| s.doc_path.is_none())
                .or(planned.steps.first())
                .map_or(0, |s| s.match_span.start_line);
            let failures = released
                .iter()
                .map(|e| {
                    obj(vec![
                        ("kind", Value::from("thrown")),
                        ("line", vint(first_line)),
                        ("message", Value::from(e.message.as_str())),
                    ])
                })
                .collect();
            example_pairs.push(("releaseFailures", Value::List(failures)));
        }
        trace_examples.push(obj(example_pairs));
    }

    let trace = obj(vec![("examples", Value::List(trace_examples))]);

    BundleArtifacts {
        doc: to_doc_artifact(doc),
        registry: to_registry_artifact(registry),
        plan: to_plan_artifact(&execution),
        trace,
    }
}
