//! The planner — port of `plan.ts` / `Plan.java`. Plans each text-bearing block
//! via the matcher, lifts block offsets to source spans, attaches trailing
//! table/fence nodes, handles the ```` ```error ```` fence, expands header-bound
//! tables into one example per row, and collects diagnostics.

use crate::ast::{Block, Doc, Fence, Row, SegmentOffset, Table, TagTarget};
use crate::cell_diff::RowCheck;
use crate::comparator::{ComparatorRegistration, find_comparator};
use crate::diagnostics::{
    Candidate, Diagnostic, DiagnosticCode, DiagnosticLevel, DiagnosticLevels, Severity,
    ambiguous_anchor, ambiguous_match, error_fence_without_step, example_without_sensor,
    oath_without_examples, reference_cycle, reference_empty, reference_not_found,
    tag_attaches_to_nothing, tag_covers_no_example, tag_merges_into_example,
};
use crate::matcher::{Hit, ParamSpan, ResolvedSteps, find_hits_indexed, resolve_hits};
use crate::media_type::{is_relative_file, media_type_of};
use crate::offsets::{java_trim, utf16_len};
use crate::reference::{
    OathWorkspace, Reference, dirname_posix, join_posix, reference_of, section_candidates,
    section_key, slugify,
};
use crate::registry::{FormatFn, Registry, StepRegistration};
use crate::sentences::{block_offset, collapse_soft_breaks, split_sentences};
use crate::span::{SourceIndex, Span};
use crate::step_index::{StepIndex, create_step_index};
use crate::step_kind::StepKind;
use crate::value::Value;
use regex::Regex;
use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::rc::Rc;
use std::sync::LazyLock;

/// The result of planning a whole [`Doc`].
pub struct ExecutionPlan {
    pub doc: Doc,
    pub examples: Vec<PlannedExample>,
    pub diagnostics: Vec<Diagnostic>,
    /// The spans of the candidate paragraphs left out because a reference
    /// block consumes the section they sit in (ADR 0016) — from this document
    /// or another. They run where they are referenced, not here, so drift
    /// treats them as neither live nor drifted (#117).
    pub consumed: Vec<Span>,
}

/// One matched-and-runnable example.
pub struct PlannedExample {
    /// What a report shows (ADR 0017): the innermost heading, `heading ›
    /// first sentence` when several examples share it, numbered when still
    /// equal. Presentation only — never an identity.
    pub name: String,
    /// The example's identity: its first paragraph's normalised text (see
    /// [`derive_example_key`]). Stable under heading edits and renumbering.
    pub key: String,
    pub scope_stack: Vec<String>,
    pub span: Span,
    pub steps: Vec<PlannedStep>,
    /// The example's tags (ADR 0020): those of the paragraphs it is made of, of
    /// the sections enclosing it and of the oath — sorted, de-duplicated. Not
    /// part of its name or key: adding or removing a tag is never drift.
    pub tags: Vec<String>,
    pub header_binding: Option<HeaderBinding>,
    pub row_checks: Option<Vec<RowCheck>>,
    pub expected_outcome: Option<String>,
    pub expected_error_message: Option<String>,
}

/// The binding paragraph shared by every row of a header-bound table.
pub struct HeaderBinding {
    pub match_span: Span,
    pub param_spans: Vec<Span>,
    pub step_def: Rc<StepRegistration>,
}

/// One matched step: text, source span, captured-parameter spans, args, and
/// attachments. `formats` aligns 1:1 with `args`.
#[derive(Clone)]
pub struct PlannedStep {
    pub text: String,
    pub match_span: Span,
    pub param_spans: Vec<Span>,
    /// The notation each parameter matched, sliced at plan time from the
    /// document the step was WRITTEN in. Consumers must use this rather than
    /// slicing the running oath's source: a step a reference block spliced in
    /// (ADR 0016) has spans in a different document.
    pub param_texts: Vec<String>,
    /// Set only on such a spliced step: the document its spans belong to.
    pub doc_path: Option<String>,
    pub step_def: Rc<StepRegistration>,
    pub args: Vec<Value>,
    pub formats: Vec<Option<FormatFn>>,
    pub data_table: Option<Table>,
    pub doc_string: Option<Fence>,
    /// The image block after the step (ADR 0023): the last argument of the
    /// handler, and for a sensor its last comparison slot.
    pub image: Option<PlannedImage>,
}

/// An image block as planned. `path` is the file from the workspace root — the
/// target resolved against the oath; the root is the directory
/// varar.config.json is in, and a path that starts with `../` climbs out of
/// it. `path` is `None` when the target is not a relative file, `media_type`
/// when the extension does not say; either fails the step when it runs. `span`
/// is the target as written: where a mismatch is anchored. `comparator` is the
/// project's comparator for `media_type`, resolved here like a step's
/// definition is; `None` when the project registered none for it.
#[derive(Clone)]
pub struct PlannedImage {
    pub target: String,
    pub path: Option<String>,
    pub media_type: Option<String>,
    pub alt: String,
    pub title: Option<String>,
    pub span: Span,
    pub comparator: Option<ComparatorRegistration>,
}

static WHITESPACE_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());
static WORD_CHAR_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[\p{L}\p{N}_]$").unwrap());

/// Plans `doc` against `registry`, with every configurable diagnostic at its
/// default level. Port of `plan()` without its `levels` argument.
pub fn plan(doc: &Doc, registry: &Registry, workspace: &OathWorkspace) -> ExecutionPlan {
    plan_with_levels(doc, registry, workspace, &DiagnosticLevels::default())
}

/// Plans `doc` against `registry`. `levels` is the `diagnostics` object of
/// varar.config.json: the level of each configurable diagnostic it names. Port
/// of `plan()`.
pub fn plan_with_levels(
    doc: &Doc,
    registry: &Registry,
    workspace: &OathWorkspace,
    levels: &DiagnosticLevels,
) -> ExecutionPlan {
    let mut diagnostics = Vec::new();
    let ctx = PlanContext::new(registry);
    let index = ctx.index_of(doc);

    // A section another oath references stops being a standalone example: it
    // runs where it is referenced, not here (ADR 0016).
    let whole_file = section_key(&doc.path, "");
    let consumed = |ex: &crate::ast::Example| {
        workspace.referenced.contains(&whole_file)
            || ex.scope_stack.iter().any(|h| {
                workspace
                    .referenced
                    .contains(&section_key(&doc.path, &slugify(h)))
            })
    };

    // Phase 1: plan each candidate paragraph independently into a "unit".
    let units: Vec<(usize, CandidateUnit)> = doc
        .examples
        .iter()
        .enumerate()
        .filter(|(_, ex)| !consumed(ex))
        .map(|(i, ex)| (i, plan_candidate(ex, doc, &ctx, &mut diagnostics)))
        .collect();

    // ADR 0020: the candidates a tag comment sits directly above, and that
    // comment's span, to report a tag that ends up tagging nothing or merging
    // into the example before it.
    let mut tagged_by: HashMap<usize, Span> = HashMap::new();
    for c in &doc.tag_comments {
        match c.target {
            TagTarget::Nothing => diagnostics.push(tag_attaches_to_nothing(c.span)),
            TagTarget::Example(i) => {
                tagged_by.insert(i, c.span);
            }
            TagTarget::Oath | TagTarget::Section => {}
        }
    }

    // Phase 2: group adjacent candidates into examples. A matching candidate
    // starts a new example, unless the candidate before it leaves the example
    // open (ADR 0022): one that ends with a table or doc string, a reference
    // block, or a list item when this one is a list item too. A reference block
    // itself always joins the open example. A heading or `---` between two
    // candidates always starts a new one. A non-matching candidate (prose) is a
    // delimiter: it closes the open example and is dropped. A header-bound table
    // candidate is standalone — it already emits one example per row.
    let mut examples: Vec<PlannedExample> = Vec::new();
    let mut open: Option<MergedExample> = None;
    // What the last candidate of the open example lets join it. `None`
    // whenever no example is open.
    let mut carry = Carry::None;
    for (unit_index, unit) in units {
        let tag_comment = tagged_by.get(&unit_index).copied();
        match unit {
            CandidateUnit::HeaderBound { rows } => {
                if let Some(m) = open.take() {
                    examples.push(finish_merged(m, &index));
                }
                carry = Carry::None;
                examples.extend(rows);
            }
            CandidateUnit::Reference(unit) => {
                // Splice the referenced section's steps in at this position.
                // Only the reference block itself is subject to the delimiter
                // rule; everything it splices in belongs to the same sequence,
                // so a section of several paragraphs stays one example.
                let preceded = unit.preceded_by_delimiter;
                let resolved =
                    resolve_reference(&unit, doc, &ctx, workspace, &mut diagnostics, &[]);
                for (i, spliced) in resolved.into_iter().enumerate() {
                    let mergeable = open.is_some() && (i > 0 || !preceded);
                    let current = if mergeable {
                        let m = open.as_mut().expect("an example is open");
                        merge_into(m, spliced, true);
                        if i == 0 {
                            // The reference block's own tags join the open example.
                            m.tags = union(&m.tags, &unit.tags);
                            if let Some(span) = tag_comment {
                                diagnostics.push(tag_merges_into_example(span));
                            }
                        }
                        m
                    } else {
                        if let Some(m) = open.take() {
                            examples.push(finish_merged(m, &index));
                        }
                        let mut fresh = start_merged(spliced);
                        // An example that OPENS with a reference is keyed by
                        // its own first matching paragraph, not by the section
                        // it pulls in — and it sits under THIS document's
                        // headings, starting at the reference block.
                        fresh.key_from_reference = true;
                        fresh.scope_stack = unit.scope_stack.clone();
                        fresh.start_offset = unit.span.start_offset;
                        // A referenced section lends its steps, not its tags.
                        fresh.tags = unit.tags.clone();
                        open.insert(fresh)
                    };
                    // A spliced unit's span is in the referenced document; the
                    // example's span is in this one. It ends at the reference
                    // block until a later paragraph of the example's own
                    // extends it.
                    current.end_offset = unit.span.end_offset;
                }
                // An example goes on after a reference block, whatever it
                // spliced in.
                if open.is_some() {
                    carry = Carry::Any;
                }
            }
            CandidateUnit::Steps(unit) => {
                if !unit.matched {
                    // Prose paragraph — a delimiter. Drop it and end the open
                    // example. A tag comment above it tags nothing.
                    if let Some(span) = tag_comment {
                        diagnostics.push(tag_attaches_to_nothing(span));
                    }
                    if let Some(m) = open.take() {
                        examples.push(finish_merged(m, &index));
                    }
                    carry = Carry::None;
                    continue;
                }
                let joins = !unit.preceded_by_delimiter
                    && match carry {
                        Carry::Any => true,
                        Carry::List => unit.list_item,
                        Carry::None => false,
                    };
                carry = if unit.attached {
                    Carry::Any
                } else if unit.list_item {
                    Carry::List
                } else {
                    Carry::None
                };
                match open.as_mut() {
                    Some(m) if joins => {
                        merge_into(m, unit, false);
                        if let Some(span) = tag_comment {
                            diagnostics.push(tag_merges_into_example(span));
                        }
                    }
                    _ => {
                        if let Some(m) = open.take() {
                            examples.push(finish_merged(m, &index));
                        }
                        open = Some(start_merged(unit));
                    }
                }
            }
        }
    }
    if let Some(m) = open.take() {
        examples.push(finish_merged(m, &index));
    }

    // A tag comment above a heading tags a section; one that covers no example
    // tags nothing (#220). A section a reference consumes runs where it is
    // referenced, so its candidates still count as covered.
    let starts: Vec<usize> = examples
        .iter()
        .map(|ex| ex.span.start_offset)
        .chain(
            doc.examples
                .iter()
                .filter(|ex| consumed(ex))
                .map(|ex| ex.span.start_offset),
        )
        .collect();
    for c in &doc.tag_comments {
        if !matches!(c.target, TagTarget::Section) {
            continue;
        }
        let (from, to) = section_range(doc, c.span.end_offset);
        if !starts.iter().any(|&offset| from <= offset && offset < to) {
            diagnostics.push(tag_covers_no_example(c.span));
        }
    }

    // A table or fence that doesn't attach to a step is just Markdown content,
    // not a mistake — it produces no diagnostic.

    // An oath that plans nothing runs nothing, and would pass by default
    // (#220). Not when a reference runs its paragraphs elsewhere, nor when an
    // error already explains why nothing was planned.
    if examples.is_empty()
        && !doc.examples.iter().any(&consumed)
        && !diagnostics.iter().any(|d| d.severity == Severity::Error)
    {
        diagnostics.push(oath_without_examples(anchor_span(doc)));
    }

    let examples = name_examples(examples);
    let without_sensor = examples_without_sensor(&examples, &diagnostics, levels);
    diagnostics.extend(without_sensor);

    ExecutionPlan {
        doc: doc.clone(),
        examples,
        diagnostics,
        consumed: doc
            .examples
            .iter()
            .filter(|ex| consumed(ex))
            .map(|ex| ex.span)
            .collect(),
    }
}

/// The offsets a section spans: from the first heading at or after `offset` to
/// the next heading of the same or a higher level, or the end of the document.
fn section_range(doc: &Doc, offset: usize) -> (usize, usize) {
    let Some(at) = doc
        .headings
        .iter()
        .position(|h| h.span.start_offset >= offset)
    else {
        return (offset, offset);
    };
    let heading = &doc.headings[at];
    let end = doc.headings[at + 1..]
        .iter()
        .find(|h| h.level <= heading.level)
        .map_or(usize::MAX, |h| h.span.start_offset);
    (heading.span.start_offset, end)
}

/// An example in which every step is a stimulus checks nothing but that its
/// steps don't throw (#220): `example-without-sensor`, at the configured
/// level. Not reported for an expected-to-fail example, whose failure is the
/// outcome, or while the oath has an error: an ambiguous sentence is not
/// planned, and it may be the sensor. A step with no role settles nothing, so
/// an example holding one is left alone. The rows of a header-bound table share
/// one diagnostic, at their binding paragraph.
fn examples_without_sensor(
    examples: &[PlannedExample],
    diagnostics: &[Diagnostic],
    levels: &DiagnosticLevels,
) -> Vec<Diagnostic> {
    let severity = match levels.level_of(DiagnosticCode::ExampleWithoutSensor) {
        DiagnosticLevel::Off => return Vec::new(),
        DiagnosticLevel::Warn => Severity::Warning,
        DiagnosticLevel::Error => Severity::Error,
    };
    if diagnostics.iter().any(|d| d.severity == Severity::Error) {
        return Vec::new();
    }
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for ex in examples {
        if ex.expected_outcome.as_deref() == Some("fail") {
            continue;
        }
        if !ex
            .steps
            .iter()
            .all(|step| step.step_def.kind == Some(StepKind::Stimulus))
        {
            continue;
        }
        let span = ex
            .header_binding
            .as_ref()
            .map_or(ex.span, |binding| binding.match_span);
        if seen.insert(span.start_offset) {
            out.push(example_without_sensor(span, severity));
        }
    }
    out
}

/// Where a diagnostic about the whole oath points: its first heading, else its
/// first paragraph, else the start of the file.
fn anchor_span(doc: &Doc) -> Span {
    doc.headings
        .first()
        .map(|h| h.span)
        .or_else(|| doc.examples.first().map(|ex| ex.span))
        .unwrap_or(Span {
            start_offset: 0,
            end_offset: 0,
            start_line: 1,
            start_col: 1,
            end_line: 1,
            end_col: 1,
        })
}

/// ADR 0017 §1. Names every example of one oath, in document order. A
/// header-bound row keeps its cell name. Any other example is named by its
/// innermost heading when it is the only example under that heading chain, by
/// `heading › first sentence` when it shares the chain, and by its first
/// sentence when no heading encloses it. Names still equal after that get
/// ` (2)`, ` (3)` … in document order.
fn name_examples(examples: Vec<PlannedExample>) -> Vec<PlannedExample> {
    let mut sharing: HashMap<&[String], usize> = HashMap::new();
    for ex in examples.iter().filter(|ex| ex.header_binding.is_none()) {
        *sharing.entry(ex.scope_stack.as_slice()).or_insert(0) += 1;
    }
    let bases: Vec<String> = examples
        .iter()
        .map(|ex| {
            if ex.header_binding.is_some() {
                ex.name.clone()
            } else {
                base_name(ex, sharing.get(ex.scope_stack.as_slice()).copied().unwrap_or(0))
            }
        })
        .collect();
    let mut seen: HashMap<String, usize> = HashMap::new();
    examples
        .into_iter()
        .zip(bases)
        .map(|(ex, base)| {
            let n = seen.entry(base.clone()).or_insert(0);
            *n += 1;
            let name = if *n == 1 {
                base
            } else {
                format!("{base} ({n})")
            };
            PlannedExample { name, ..ex }
        })
        .collect()
}

fn base_name(ex: &PlannedExample, sharing_chain: usize) -> String {
    match ex.scope_stack.last() {
        None => first_sentence(&ex.key),
        Some(heading) if sharing_chain > 1 => {
            format!("{heading} \u{203a} {}", first_sentence(&ex.key))
        }
        Some(heading) => heading.clone(),
    }
}

/// The first sentence of an example's key, split as steps are, without its
/// terminator.
fn first_sentence(key: &str) -> String {
    let mut first = split_sentences(key)
        .into_iter()
        .next()
        .map_or_else(|| key.to_string(), |s| s.text);
    if first.ends_with(['.', '!', '?']) {
        first.pop();
    }
    first
}

/// What one [`plan`] call derives once and every candidate then shares: the
/// index that narrows which steps a sentence is tried against, and a
/// [`SourceIndex`] per document spans are taken from — the planned one, plus any
/// a reference block reaches into. Deriving either per sentence or per span is
/// what made planning cost sentences × steps and spans × document length
/// (varar-dev/varar#130).
struct PlanContext<'r> {
    registry: &'r Registry,
    step_index: StepIndex,
    /// Keyed by the document's address: every document is borrowed for the
    /// whole `plan` call, so the address stays put and names one document.
    indexes: RefCell<HashMap<*const Doc, Rc<SourceIndex>>>,
}

impl<'r> PlanContext<'r> {
    fn new(registry: &'r Registry) -> PlanContext<'r> {
        PlanContext {
            registry,
            step_index: create_step_index(&registry.steps),
            indexes: RefCell::new(HashMap::new()),
        }
    }

    fn index_of(&self, doc: &Doc) -> Rc<SourceIndex> {
        self.indexes
            .borrow_mut()
            .entry(doc as *const Doc)
            .or_insert_with(|| Rc::new(SourceIndex::new(&doc.source)))
            .clone()
    }
}

/// A step-bearing candidate accumulating into one example while adjacent matching
/// candidates keep merging in.
struct MergedExample {
    key: String,
    scope_stack: Vec<String>,
    start_offset: usize,
    end_offset: usize,
    steps: Vec<PlannedStep>,
    tags: Vec<String>,
    expected_outcome: Option<String>,
    expected_error_message: Option<String>,
    /// True while the key came from a spliced (referenced) paragraph and is
    /// waiting to be replaced by the example's own first matching paragraph.
    key_from_reference: bool,
}

/// One candidate paragraph, planned in isolation.
enum CandidateUnit {
    HeaderBound {
        rows: Vec<PlannedExample>,
    },
    /// A reference block: its whole text is a link to an oath section, whose
    /// steps are spliced in here (ADR 0016). Never prose, so it does not close
    /// the open example.
    Reference(ReferenceUnit),
    Steps(StepsUnit),
}

struct ReferenceUnit {
    reference: Reference,
    preceded_by_delimiter: bool,
    span: Span,
    /// The referring document's headings at the reference block: an example
    /// the block opens sits under THESE, not the referenced section's.
    scope_stack: Vec<String>,
    tags: Vec<String>,
}

/// What may join the open example after its last candidate (ADR 0022): any
/// matching candidate, only a list item, or nothing.
#[derive(Clone, Copy)]
enum Carry {
    Any,
    List,
    None,
}

struct StepsUnit {
    matched: bool,
    preceded_by_delimiter: bool,
    /// The candidate is a list item: the next item of the list joins it.
    list_item: bool,
    /// A table or doc string follows the candidate's text: the next matching
    /// candidate joins it.
    attached: bool,
    key: String,
    scope_stack: Vec<String>,
    span: Span,
    steps: Vec<PlannedStep>,
    tags: Vec<String>,
    expected_outcome: Option<String>,
    expected_error_message: Option<String>,
}

/// The sorted, de-duplicated union of two tag lists.
fn union(a: &[String], b: &[String]) -> Vec<String> {
    a.iter()
        .chain(b)
        .cloned()
        .collect::<std::collections::BTreeSet<String>>()
        .into_iter()
        .collect()
}

fn start_merged(unit: StepsUnit) -> MergedExample {
    MergedExample {
        key: unit.key,
        scope_stack: unit.scope_stack,
        start_offset: unit.span.start_offset,
        end_offset: unit.span.end_offset,
        steps: unit.steps,
        tags: unit.tags,
        expected_outcome: unit.expected_outcome,
        expected_error_message: unit.expected_error_message,
        key_from_reference: false,
    }
}

fn merge_into(open: &mut MergedExample, unit: StepsUnit, from_reference: bool) {
    if open.key_from_reference && !from_reference {
        open.key = unit.key.clone();
        open.scope_stack = unit.scope_stack.clone();
        open.key_from_reference = false;
    }
    open.end_offset = unit.span.end_offset;
    open.steps.extend(unit.steps);
    // A spliced paragraph's tags belong to the section it was written in.
    if !from_reference {
        open.tags = union(&open.tags, &unit.tags);
    }
    // Any error fence in a merged part marks the whole example expected-to-fail;
    // keep the first message we see.
    if unit.expected_outcome.as_deref() == Some("fail") {
        open.expected_outcome = Some("fail".to_string());
        if open.expected_error_message.is_none() && unit.expected_error_message.is_some() {
            open.expected_error_message = unit.expected_error_message;
        }
    }
}

fn finish_merged(open: MergedExample, index: &SourceIndex) -> PlannedExample {
    let span = index.span(open.start_offset, open.end_offset);
    PlannedExample {
        // Named once the whole oath is planned (name_examples).
        name: open.key.clone(),
        key: open.key,
        scope_stack: open.scope_stack,
        span,
        steps: open.steps,
        tags: open.tags,
        header_binding: None,
        row_checks: None,
        expected_outcome: open.expected_outcome,
        expected_error_message: open.expected_error_message,
    }
}

/// Resolve one reference block into the step-bearing units of the section it
/// names, recursively: a referenced section may itself contain reference
/// blocks, to any depth (ADR 0016 leaves depth to the author's judgement).
/// `chain` carries the sections currently being resolved so a repeat is
/// reported as a cycle instead of recursing forever.
fn resolve_reference(
    unit: &ReferenceUnit,
    from: &Doc,
    ctx: &PlanContext,
    workspace: &OathWorkspace,
    diagnostics: &mut Vec<Diagnostic>,
    chain: &[String],
) -> Vec<StepsUnit> {
    let key = section_key(&unit.reference.path, &unit.reference.slug);
    if chain.contains(&key) {
        let mut cycle = chain.to_vec();
        cycle.push(key);
        diagnostics.push(reference_cycle(&cycle, unit.span));
        return Vec::new();
    }
    // A same-file reference resolves against the document being planned, which
    // is not necessarily in the workspace.
    let target = if unit.reference.path == from.path {
        Some(from)
    } else {
        workspace.docs.get(&unit.reference.path)
    };
    let Some(target) = target else {
        diagnostics.push(reference_not_found(
            &unit.reference.text,
            &unit.reference.path,
            unit.span,
        ));
        return Vec::new();
    };
    // Two headings that slugify identically make the anchor name two sections;
    // that is reported, not guessed, and it is not `reference-empty`. A
    // whole-file reference (empty slug) names the document, never a heading.
    if !unit.reference.slug.is_empty() {
        let named: Vec<usize> = target
            .headings
            .iter()
            .filter(|h| slugify(&h.text) == unit.reference.slug)
            .map(|h| h.span.start_line)
            .collect();
        if named.len() > 1 {
            diagnostics.push(ambiguous_anchor(
                &unit.reference.text,
                &unit.reference.path,
                &unit.reference.slug,
                &named,
                unit.span,
            ));
            return Vec::new();
        }
    }
    let mut out: Vec<StepsUnit> = Vec::new();
    let mut deeper: Vec<String> = chain.to_vec();
    deeper.push(key);
    for candidate in section_candidates(target, &unit.reference.slug) {
        match plan_candidate(candidate, target, ctx, diagnostics) {
            CandidateUnit::Reference(nested) => {
                out.extend(resolve_reference(&nested, target, ctx, workspace, diagnostics, &deeper))
            }
            // A header-bound table produces one example per row, which a
            // spliced step list cannot express; an `error` fence declares an
            // outcome for an example, not for a reusable fragment. Both are
            // left out.
            CandidateUnit::HeaderBound { .. } => {}
            CandidateUnit::Steps(planned) => {
                if planned.matched {
                    out.push(tag_with_doc(planned, &target.path, &from.path));
                }
            }
        }
    }
    if out.is_empty() {
        diagnostics.push(reference_empty(
            &unit.reference.text,
            &unit.reference.path,
            &unit.reference.slug,
            unit.span,
        ));
    }
    out
}

/// Carry the source document's identity on every spliced step, so a failure in
/// a referenced section reports spans against the file they were written in
/// rather than the file being run.
fn tag_with_doc(mut unit: StepsUnit, doc_path: &str, host_path: &str) -> StepsUnit {
    if doc_path == host_path {
        return unit;
    }
    for step in &mut unit.steps {
        step.doc_path = Some(doc_path.to_string());
    }
    unit
}

/// Plan a single candidate paragraph (plus its attached tables/fences) in
/// isolation. Emits ambiguity / error-fence diagnostics into `diagnostics`.
fn plan_candidate(
    ex: &crate::ast::Example,
    doc: &Doc,
    ctx: &PlanContext,
    diagnostics: &mut Vec<Diagnostic>,
) -> CandidateUnit {
    // A block whose whole text is a link to an oath section is a reference, not
    // content: never matched against step definitions, and never prose.
    if let Some(text) = ex.body.first().and_then(block_text_of) {
        if let Some(reference) = reference_of(text, &doc.path) {
            return CandidateUnit::Reference(ReferenceUnit {
                reference,
                preceded_by_delimiter: ex.preceded_by_delimiter,
                span: ex.span,
                scope_stack: ex.scope_stack.clone(),
                tags: ex.tags.clone(),
            });
        }
    }

    let index = ctx.index_of(doc);
    let mut had_ambiguous = false;
    let body = &ex.body;

    // Pass 1: plan each text-bearing block, collecting steps per body index.
    let mut steps_by_block: BTreeMap<usize, Vec<PlannedStep>> = BTreeMap::new();
    for (idx, block) in body.iter().enumerate() {
        if !is_text_bearing(block) {
            continue;
        }
        let text = text_of(block);
        let (block_hits, ambiguities) = plan_block(text, ctx);
        for collision in &ambiguities {
            let span = lift_span(&index, block, collision.match_start, collision.match_end);
            let candidates: Vec<Candidate> = collision
                .candidates
                .iter()
                .map(|c| Candidate {
                    expression: c.expression.clone(),
                    source_file: c.step_def.expression_source_file.clone(),
                    source_line: c.step_def.expression_source_line,
                })
                .collect();
            let step_text = collapse_soft_breaks(SourceIndex::new(text).slice(
                text,
                collision.match_start,
                collision.match_end,
            ));
            diagnostics.push(ambiguous_match(&step_text, span, &candidates));
            had_ambiguous = true;
        }
        if !had_ambiguous && !block_hits.is_empty() {
            // Hit offsets are UTF-16 offsets into the block's text.
            let text_index = SourceIndex::new(text);
            let block_steps: Vec<PlannedStep> = block_hits
                .into_iter()
                .map(|hit| PlannedStep {
                    text: collapse_soft_breaks(text_index.slice(
                        text,
                        hit.match_start,
                        hit.match_end,
                    )),
                    match_span: lift_span(&index, block, hit.match_start, hit.match_end),
                    param_spans: hit
                        .param_spans
                        .iter()
                        .map(|p| lift_span(&index, block, p.start, p.end))
                        .collect(),
                    param_texts: hit
                        .param_spans
                        .iter()
                        .map(|p| collapse_soft_breaks(text_index.slice(text, p.start, p.end)))
                        .collect(),
                    doc_path: None,
                    step_def: hit.step_def,
                    args: hit.args,
                    formats: hit.formats,
                    data_table: None,
                    doc_string: None,
                    image: None,
                })
                .collect();
            steps_by_block.insert(idx, block_steps);
        }
    }

    // Header-bound table: iterate row by row.
    let bound = if had_ambiguous {
        None
    } else {
        detect_header_bound(body, &steps_by_block, &index)
    };
    if let Some(bound) = bound {
        let header_binding = HeaderBinding {
            match_span: bound.step.match_span,
            param_spans: bound.header_spans.clone(),
            step_def: bound.step.step_def.clone(),
        };
        let header_cells = &bound.table.header.cells;
        let mut rows = Vec::new();
        for row in &bound.table.rows {
            let mut row_object = BTreeMap::new();
            for (i, header) in header_cells.iter().enumerate() {
                row_object.insert(header.clone(), Value::from(cell_at(row, i)));
            }
            let mut row_args = bound.step.args.clone();
            row_args.push(Value::Map(row_object));
            let row_step = PlannedStep {
                match_span: row.span,
                args: row_args,
                data_table: None,
                doc_string: None,
                image: None,
                ..bound.step.clone()
            };
            let row_checks: Vec<RowCheck> = header_cells
                .iter()
                .enumerate()
                .map(|(i, header)| {
                    RowCheck::new(header.clone(), cell_at(row, i), cell_span_at(row, i))
                })
                .collect();
            let mut nested_scope = ex.scope_stack.clone();
            nested_scope.push(bound.step.text.clone());
            let cells = row.cells.join(" / ");
            rows.push(PlannedExample {
                name: cells.clone(),
                key: cells,
                scope_stack: nested_scope,
                span: row.span,
                steps: vec![row_step],
                // Every row carries its binding paragraph's tags.
                tags: ex.tags.clone(),
                header_binding: Some(HeaderBinding {
                    match_span: header_binding.match_span,
                    param_spans: header_binding.param_spans.clone(),
                    step_def: header_binding.step_def.clone(),
                }),
                row_checks: Some(row_checks),
                expected_outcome: None,
                expected_error_message: None,
            });
        }
        return CandidateUnit::HeaderBound { rows };
    }

    // An ```error fence anywhere marks the candidate expected-to-fail.
    let error_fence: Option<&Fence> = body.iter().find_map(|b| match b {
        Block::Fence(f) if f.info == "error" => Some(f),
        _ => None,
    });

    // Pass 2: table/fence immediately after a step-bearing block.
    type Attachment = (Option<Table>, Option<Fence>, Option<PlannedImage>);
    let mut attachments: BTreeMap<usize, Attachment> = BTreeMap::new();
    for (idx, here) in body.iter().enumerate().skip(1) {
        match here {
            Block::Table(table) if steps_by_block.contains_key(&(idx - 1)) => {
                attachments.entry(idx - 1).or_default().0 = Some(table.clone());
            }
            Block::Fence(fence)
                if fence.info != "error" && steps_by_block.contains_key(&(idx - 1)) =>
            {
                attachments.entry(idx - 1).or_default().1 = Some(fence.clone());
            }
            Block::Image(image) if steps_by_block.contains_key(&(idx - 1)) => {
                let media_type = media_type_of(&image.target);
                attachments.entry(idx - 1).or_default().2 = Some(PlannedImage {
                    target: image.target.clone(),
                    path: is_relative_file(&image.target)
                        .then(|| join_posix(dirname_posix(&doc.path), &image.target)),
                    media_type: media_type.map(str::to_string),
                    alt: image.alt.clone(),
                    title: image.title.clone(),
                    span: image.target_span,
                    comparator: media_type
                        .and_then(|m| find_comparator(&ctx.registry.comparators, m))
                        .cloned(),
                });
            }
            _ => {}
        }
    }

    // Pass 3: rebuild the final step list, applying attachments to the last
    // step of each block.
    let mut final_steps = Vec::new();
    for idx in 0..body.len() {
        let Some(steps_at_idx) = steps_by_block.get(&idx) else {
            continue;
        };
        let attach = attachments.get(&idx);
        let last = steps_at_idx.len() - 1;
        for (s, step) in steps_at_idx.iter().enumerate() {
            if s == last {
                if let Some((data_table, doc_string, image)) = attach {
                    let mut with_attach = step.clone();
                    with_attach.data_table = data_table.clone();
                    with_attach.doc_string = doc_string.clone();
                    with_attach.image = image.clone();
                    final_steps.push(with_attach);
                    continue;
                }
            }
            final_steps.push(step.clone());
        }
    }

    let runnable_steps = if had_ambiguous {
        Vec::new()
    } else {
        final_steps
    };

    // An `error` fence declares the candidate expected-to-fail, but here there's
    // no runnable step to produce that failure (nothing matched, or the match was
    // ambiguous). That's an author mistake, not silent Markdown — flag it.
    if let Some(fence) = error_fence {
        if runnable_steps.is_empty() {
            diagnostics.push(error_fence_without_step(fence.span));
        }
    }

    let (expected_outcome, expected_error_message) = match error_fence {
        Some(fence) => {
            let trimmed = java_trim(&fence.body);
            let msg = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            };
            (Some("fail".to_string()), msg)
        }
        None => (None, None),
    };

    CandidateUnit::Steps(StepsUnit {
        matched: !runnable_steps.is_empty(),
        preceded_by_delimiter: ex.preceded_by_delimiter,
        list_item: matches!(ex.body.first(), Some(Block::ListItem(_))),
        attached: ex.body.len() > 1,
        key: derive_example_key(body),
        scope_stack: ex.scope_stack.clone(),
        span: ex.span,
        steps: runnable_steps,
        tags: ex.tags.clone(),
        expected_outcome,
        expected_error_message,
    })
}

struct Ambiguity {
    match_start: usize,
    match_end: usize,
    candidates: Vec<Hit>,
}

fn plan_block(text: &str, ctx: &PlanContext) -> (Vec<Hit>, Vec<Ambiguity>) {
    let mut all_steps = Vec::new();
    let mut all_ambiguities = Vec::new();
    for sentence in split_sentences(text) {
        let adjusted: Vec<Hit> = find_hits_indexed(&sentence.text, ctx.registry, &ctx.step_index)
            .into_iter()
            .map(|h| {
                let param_spans = h
                    .param_spans
                    .iter()
                    .map(|p| ParamSpan {
                        start: block_offset(&sentence, p.start),
                        end: block_offset(&sentence, p.end),
                    })
                    .collect();
                Hit {
                    expression: h.expression,
                    step_def: h.step_def,
                    match_start: block_offset(&sentence, h.match_start),
                    match_end: block_offset(&sentence, h.match_end),
                    args: h.args,
                    param_spans,
                    formats: h.formats,
                }
            })
            .collect();
        match resolve_hits(adjusted) {
            ResolvedSteps::Ambiguous(collisions) => {
                for c in collisions {
                    all_ambiguities.push(Ambiguity {
                        match_start: c.match_start,
                        match_end: c.match_end,
                        candidates: c.candidates,
                    });
                }
            }
            ResolvedSteps::Ok(steps) => {
                if !steps.is_empty() {
                    all_steps.extend(steps);
                }
            }
        }
    }
    (all_steps, all_ambiguities)
}

struct HeaderBoundResult {
    table: Table,
    step: PlannedStep,
    header_spans: Vec<Span>,
}

fn detect_header_bound(
    body: &[Block],
    steps_by_block: &BTreeMap<usize, Vec<PlannedStep>>,
    index: &SourceIndex,
) -> Option<HeaderBoundResult> {
    for idx in 1..body.len() {
        let Block::Table(table) = &body[idx] else {
            continue;
        };
        let above = &body[idx - 1];
        if !is_text_bearing(above) {
            continue;
        }
        let Some(steps) = steps_by_block.get(&(idx - 1)) else {
            continue;
        };
        if steps.is_empty() {
            continue;
        }
        let above_text = text_of(above);
        let header_cells = &table.header.cells;
        let mut offsets = Vec::with_capacity(header_cells.len());
        let mut any_missing = false;
        for cell in header_cells {
            match word_offset(above_text, cell) {
                Some(o) => offsets.push(o),
                None => {
                    any_missing = true;
                    offsets.push(0);
                }
            }
        }
        if any_missing {
            continue;
        }
        let header_spans: Vec<Span> = header_cells
            .iter()
            .zip(&offsets)
            .map(|(cell, &o)| lift_span(index, above, o, o + utf16_len(cell)))
            .collect();
        return Some(HeaderBoundResult {
            table: table.clone(),
            step: steps.last().unwrap().clone(),
            header_spans,
        });
    }
    None
}

/// UTF-16 offset of `word` in `haystack` as a whole word (case-sensitive), or
/// `None`. Manual scan replacing Java's lookbehind/lookaround regex.
fn word_offset(haystack: &str, word: &str) -> Option<usize> {
    if word.is_empty() {
        return None;
    }
    let mut from = 0;
    while let Some(rel) = haystack[from..].find(word) {
        let at = from + rel;
        let before_ok = haystack[..at]
            .chars()
            .next_back()
            .is_none_or(|c| !is_word_char(c));
        let after = at + word.len();
        let after_ok = haystack[after..]
            .chars()
            .next()
            .is_none_or(|c| !is_word_char(c));
        if before_ok && after_ok {
            return Some(crate::offsets::utf16_index(haystack, at));
        }
        from = at + haystack[at..].chars().next().map_or(1, char::len_utf8);
    }
    None
}

fn is_word_char(c: char) -> bool {
    let mut buf = [0u8; 4];
    WORD_CHAR_RE.is_match(c.encode_utf8(&mut buf))
}

/// The example key (ADR 0017): the primary block's text with whitespace
/// collapsed and a single trailing terminator stripped — one line, since
/// `varar.lock` stores one per line. Port of `deriveExampleKey`.
pub fn derive_example_key(body: &[Block]) -> String {
    let Some(primary) = body.iter().find(|b| is_text_bearing(b)) else {
        return String::new();
    };
    let collapsed = WHITESPACE_RE.replace_all(text_of(primary), " ");
    let mut name = java_trim(&collapsed).to_string();
    if let Some(last) = name.chars().last() {
        if last == '.' || last == '!' || last == '?' {
            name.pop();
        }
    }
    name
}

fn is_text_bearing(block: &Block) -> bool {
    matches!(block, Block::Paragraph(_) | Block::ListItem(_) | Block::Blockquote(_))
}

fn text_of(block: &Block) -> &str {
    match block {
        Block::Paragraph(p) => &p.text,
        Block::ListItem(l) => &l.text,
        Block::Blockquote(b) => &b.text,
        _ => panic!("not a text-bearing block"),
    }
}

fn cell_at(row: &Row, i: usize) -> &str {
    row.cells.get(i).map_or("", |c| c.as_str())
}

fn cell_span_at(row: &Row, i: usize) -> Span {
    row.cell_spans.get(i).copied().unwrap_or(row.span)
}

fn segment_map_of(block: &Block) -> Option<&[SegmentOffset]> {
    match block {
        Block::Paragraph(p) => Some(&p.segment_map),
        Block::ListItem(l) => Some(&l.segment_map),
        Block::Blockquote(b) => Some(&b.segment_map),
        _ => None,
    }
}

fn lift_span(index: &SourceIndex, block: &Block, block_start: usize, block_end: usize) -> Span {
    match segment_map_of(block) {
        Some(sm) => {
            let start = lift_segment_offset(sm, block_start);
            let end = lift_segment_offset(sm, block_end);
            index.span(start, end)
        }
        None => block.span(),
    }
}

fn lift_segment_offset(segment_map: &[SegmentOffset], text_offset: usize) -> usize {
    let mut best = segment_map.first();
    for entry in segment_map {
        if entry.text_offset <= text_offset {
            best = Some(entry);
        }
    }
    let best = best.expect("empty segmentMap");
    best.source_offset + (text_offset - best.text_offset)
}

fn block_text_of(block: &Block) -> Option<&str> {
    match block {
        Block::Paragraph(p) => Some(&p.text),
        Block::ListItem(l) => Some(&l.text),
        Block::Blockquote(b) => Some(&b.text),
        _ => None,
    }
}
