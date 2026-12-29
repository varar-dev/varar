//! Port of `DriftTest.java` / `drift.test.ts` (unit-gated; drift has no golden).

use std::collections::BTreeMap;
use varar_core::drift::{
    BaselineStore, Drifted, LOCK_HEADER, LockFile, NewExample, OathBaseline, derive_oath_baseline,
    detect_drift, live_examples, message, new_example_notice, new_examples, parse_lock_file,
    prune_baselines, prune_lock_file, reconcile_drift, stringify_lock_file,
};
use varar_core::handler::Handler;
use varar_core::parse::parse;
use varar_core::plan::{ExecutionPlan, plan};
use varar_core::reference::{build_workspace, empty_workspace};
use varar_core::registry::{Registry, add_step, create_registry};
use varar_core::span::Span;
use varar_core::step_kind::StepKind;

fn reg(with_step: bool) -> Registry {
    let r = create_registry();
    if with_step {
        add_step(&r, "I withdraw {int}", "steps.ts", 1, Handler::noop(), Some(StepKind::Stimulus))
            .unwrap()
    } else {
        r
    }
}

fn roman_reg(with_step: bool) -> Registry {
    let r = create_registry();
    if with_step {
        add_step(
            &r,
            "a decimal and a roman number",
            "steps.ts",
            1,
            Handler::noop(),
            Some(StepKind::Sensor),
        )
        .unwrap()
    } else {
        r
    }
}

fn plan_of(source: &str, r: &Registry) -> ExecutionPlan {
    plan(&parse("w.md", source), r, &empty_workspace())
}

fn bare(drifts: &[Drifted]) -> Vec<String> {
    drifts
        .iter()
        .map(|d| format!("{}@{}", d.name, d.line))
        .collect()
}

#[derive(Default)]
struct MemoryStore {
    contents: Option<String>,
}

impl BaselineStore for MemoryStore {
    fn read(&self) -> Option<String> {
        self.contents.clone()
    }
    fn write(&mut self, c: &str) {
        self.contents = Some(c.to_string());
    }
}

fn strings(texts: &[&str]) -> Vec<String> {
    texts.iter().map(|t| (*t).to_string()).collect()
}

fn lock_of(entries: &[(&str, &[&str])]) -> LockFile {
    LockFile {
        version: 3,
        oaths: entries
            .iter()
            .map(|(path, paragraphs)| {
                (
                    (*path).to_string(),
                    OathBaseline {
                        paragraphs: strings(paragraphs),
                    },
                )
            })
            .collect(),
    }
}

#[test]
fn live_examples_records_one_entry_per_example_producing_paragraph() {
    let doc = parse("w.md", "I withdraw 40.");
    assert_eq!(
        strings(&["I withdraw 40"]),
        live_examples(&doc, &plan_of("I withdraw 40.", &reg(true)))
    );
}

#[test]
fn a_never_matched_paragraph_is_not_recorded_as_a_live_example() {
    let doc = parse("w.md", "Just some prose.");
    assert!(live_examples(&doc, &plan_of("Just some prose.", &reg(true))).is_empty());
}

#[test]
fn derive_oath_baseline_records_the_live_paragraph_texts_and_nothing_else() {
    let source = "I withdraw 40.";
    let doc = parse("w.md", source);
    let baseline = derive_oath_baseline(&doc, &plan_of(source, &reg(true)));
    assert_eq!(
        OathBaseline {
            paragraphs: strings(&["I withdraw 40"])
        },
        baseline
    );
}

#[test]
fn no_baseline_means_no_drift() {
    let doc = parse("w.md", "I withdraw 40.");
    assert!(detect_drift(None, &doc, &plan_of("I withdraw 40.", &reg(true))).is_empty());
}

#[test]
fn a_renamed_step_drifts() {
    let source = "I withdraw 40.";
    let doc = parse("w.md", source);
    let baseline = derive_oath_baseline(&doc, &plan_of(source, &reg(true)));
    assert_eq!(
        vec!["I withdraw 40@1".to_string()],
        bare(&detect_drift(Some(&baseline), &doc, &plan_of(source, &reg(false))))
    );
}

#[test]
fn an_in_place_typo_drifts() {
    let before = "I withdraw 40.";
    let baseline = derive_oath_baseline(&parse("w.md", before), &plan_of(before, &reg(true)));
    let after = "I withdrraw 40.";
    let after_doc = parse("w.md", after);
    assert_eq!(
        vec!["I withdraw 40@1".to_string()],
        bare(&detect_drift(Some(&baseline), &after_doc, &plan_of(after, &reg(true))))
    );
}

#[test]
fn a_deleted_paragraph_is_not_drift() {
    let before = "I withdraw 40.";
    let baseline = derive_oath_baseline(&parse("w.md", before), &plan_of(before, &reg(true)));
    let after_doc = parse("w.md", "");
    assert!(detect_drift(Some(&baseline), &after_doc, &plan_of("", &reg(true))).is_empty());
}

#[test]
fn moving_and_rewording_a_still_matching_example_does_not_drift() {
    let before = "I withdraw 40.\n\nI withdraw 10.";
    let baseline = derive_oath_baseline(&parse("w.md", before), &plan_of(before, &reg(true)));
    let after = "I withdraw 11.\n\nI withdraw 40.";
    assert!(
        detect_drift(Some(&baseline), &parse("w.md", after), &plan_of(after, &reg(true)))
            .is_empty()
    );
}

#[test]
fn move_reword_prose_on_old_line_does_not_false_positive() {
    let before = "I withdraw 40.";
    let baseline = derive_oath_baseline(&parse("w.md", before), &plan_of(before, &reg(true)));
    let after = "Just some notes.\n\nI withdraw 41.";
    assert!(
        detect_drift(Some(&baseline), &parse("w.md", after), &plan_of(after, &reg(true)))
            .is_empty()
    );
}

#[test]
fn a_paragraph_rewritten_past_recognition_is_not_drift() {
    let before = "I withdraw 40.";
    let baseline = derive_oath_baseline(&parse("w.md", before), &plan_of(before, &reg(true)));
    let after = "The branch closed years ago.";
    assert!(
        detect_drift(Some(&baseline), &parse("w.md", after), &plan_of(after, &reg(true)))
            .is_empty()
    );
}

const ROMAN: &str = "Each row gives a decimal and a roman number:\n\n| decimal | roman |\n| ------: | :---- |\n| 3 | III |\n| 9 | IX |\n";

#[test]
fn header_bound_table_records_its_binding_paragraph_once() {
    let doc = parse("r.md", ROMAN);
    assert_eq!(
        strings(&["Each row gives a decimal and a roman number:"]),
        live_examples(&doc, &plan(&doc, &roman_reg(true), &empty_workspace()))
    );
}

#[test]
fn a_header_bound_binding_paragraph_that_stops_matching_drifts() {
    let doc = parse("r.md", ROMAN);
    let baseline = derive_oath_baseline(&doc, &plan(&doc, &roman_reg(true), &empty_workspace()));
    assert_eq!(
        vec!["Each row gives a decimal and a roman number:@1".to_string()],
        bare(&detect_drift(
            Some(&baseline),
            &doc,
            &plan(&doc, &roman_reg(false), &empty_workspace())
        ))
    );
}

#[test]
fn reconcile_records_then_reports_and_preserves_on_drift() {
    let source = "I withdraw 40.";
    let doc = parse("w.md", source);
    let mut store = MemoryStore::default();
    assert!(
        reconcile_drift(&mut store, "w.md", &doc, &plan_of(source, &reg(true)), false)
            .drifts
            .is_empty()
    );
    let before_lock = store.contents.clone();
    let drifts =
        reconcile_drift(&mut store, "w.md", &doc, &plan_of(source, &reg(false)), false).drifts;
    assert_eq!(vec!["I withdraw 40@1".to_string()], bare(&drifts));
    assert_eq!(before_lock, store.contents); // preserved while unacknowledged
}

#[test]
fn reconcile_update_mode_accepts_drift() {
    let source = "I withdraw 40.";
    let doc = parse("w.md", source);
    let mut store = MemoryStore::default();
    reconcile_drift(&mut store, "w.md", &doc, &plan_of(source, &reg(true)), false);
    assert!(
        reconcile_drift(&mut store, "w.md", &doc, &plan_of(source, &reg(false)), true)
            .drifts
            .is_empty()
    );
    let lock = parse_lock_file(store.contents.as_ref().unwrap()).unwrap();
    assert!(lock.oaths.get("w.md").unwrap().paragraphs.is_empty());
}

#[test]
fn parse_round_trips_a_valid_lock() {
    let lock = lock_of(&[
        ("library.md", &["I check out", "I return it", "I check out"]),
        ("consumed.md", &[]),
    ]);
    assert_eq!(Some(lock.clone()), parse_lock_file(&stringify_lock_file(&lock)));
}

#[test]
fn stringify_writes_one_paragraph_per_line_paths_sorted_a_bare_path_for_none() {
    let lock = lock_of(&[("zebra.md", &["I stripe", "I gallop"]), ("alpha.md", &[])]);
    assert_eq!(
        format!("{LOCK_HEADER}\nalpha.md\nzebra.md\tI stripe\nzebra.md\tI gallop\n"),
        stringify_lock_file(&lock)
    );
}

#[test]
fn the_header_is_exact() {
    assert_eq!(
        "# varar.lock v3 \u{2014} generated by Varar; commit it. See https://varar.dev/reference/examples/#drift-detection",
        LOCK_HEADER
    );
}

#[test]
fn parse_ignores_blank_and_comment_lines_and_crlf_line_endings() {
    let text = format!("{LOCK_HEADER}\r\n\r\n# a note\r\nw.md\tI withdraw 40\r\n");
    assert_eq!(Some(lock_of(&[("w.md", &["I withdraw 40"])])), parse_lock_file(&text));
}

#[test]
fn parse_rejects_malformed_input() {
    assert!(parse_lock_file("not a lock").is_none());
    assert!(parse_lock_file("w.md\tI withdraw 40\n").is_none()); // no header
    assert!(parse_lock_file(&format!("{LOCK_HEADER}\n\tI withdraw 40\n")).is_none()); // no path
    assert!(parse_lock_file("{}").is_none()); // JSON, but not a version 2 lock
    assert!(parse_lock_file("{\"version\":1,\"specs\":{}}").is_none()); // old version-1 format
    assert!(parse_lock_file("{\"version\":2,\"oaths\":{\"a.md\":{}}}").is_none());
}

// ADR 0017: a version 2 varar.lock.json still reads while a project migrates.
// Only the names survive; sourceHash was never read and line only broke ties.
#[test]
fn parse_reads_a_version_2_lock_json_as_paragraph_texts() {
    let legacy = r#"{"version":2,"oaths":{"w.md":{"sourceHash":"fnv1a:1a2b3c4d","examples":[{"name":"I withdraw 40","line":1},{"name":"I withdraw 10","line":3}]}}}"#;
    assert_eq!(
        Some(lock_of(&[("w.md", &["I withdraw 40", "I withdraw 10"])])),
        parse_lock_file(legacy)
    );
}

// Without `line`, repeated paragraphs pair up by occurrence: the k-th repeat in
// the lock is the k-th equally similar paragraph in the document, so each one
// drifts at its own place instead of all of them at the first copy.
#[test]
fn repeated_paragraphs_that_stop_matching_each_drift_at_their_own_occurrence() {
    let source = "I withdraw 40.\n\n---\n\nI withdraw 40.\n\n---\n\nI withdraw 40.";
    let doc = parse("w.md", source);
    let baseline = derive_oath_baseline(&doc, &plan_of(source, &reg(true)));
    assert_eq!(strings(&["I withdraw 40", "I withdraw 40", "I withdraw 40"]), baseline.paragraphs);
    assert_eq!(
        strings(&["I withdraw 40@1", "I withdraw 40@5", "I withdraw 40@9"]),
        bare(&detect_drift(Some(&baseline), &doc, &plan_of(source, &reg(false))))
    );
}

#[test]
fn a_lock_listing_a_paragraph_more_often_than_the_document_reuses_the_last_copy() {
    let source = "I withdraw 40.";
    let doc = parse("w.md", source);
    let baseline = OathBaseline {
        paragraphs: strings(&["I withdraw 40", "I withdraw 40"]),
    };
    assert_eq!(
        strings(&["I withdraw 40@1", "I withdraw 40@1"]),
        bare(&detect_drift(Some(&baseline), &doc, &plan_of(source, &reg(false))))
    );
}

// ---- Merged examples keep per-paragraph drift granularity (ADR 0012) -------

fn deposit_withdraw_reg(with_deposit: bool) -> Registry {
    let mut r = create_registry();
    if with_deposit {
        r = add_step(
            &r,
            "I deposit {int}",
            "steps.ts",
            1,
            Handler::noop(),
            Some(StepKind::Stimulus),
        )
        .unwrap();
    }
    add_step(&r, "I withdraw {int}", "steps.ts", 2, Handler::noop(), Some(StepKind::Stimulus))
        .unwrap()
}

#[test]
fn two_list_items_that_merge_into_one_example_are_each_a_live_baseline_entry() {
    let source = "- I deposit 100.\n- I withdraw 40.";
    let doc = parse("w.md", source);
    let plan1 = plan(&doc, &deposit_withdraw_reg(true), &empty_workspace());
    // One planned example (the two items merged), but two live entries.
    assert_eq!(1, plan1.examples.len());
    assert_eq!(strings(&["I deposit 100", "I withdraw 40"]), live_examples(&doc, &plan1));
}

// ADR 0022: the baseline lists paragraphs, not examples, so it is the same
// whether two paragraphs are one example or two.
#[test]
fn two_paragraphs_that_are_two_examples_leave_the_same_baseline_as_when_they_were_one() {
    let source = "I deposit 100.\n\nI withdraw 40.";
    let doc = parse("w.md", source);
    let plan1 = plan(&doc, &deposit_withdraw_reg(true), &empty_workspace());
    assert_eq!(2, plan1.examples.len());
    assert_eq!(strings(&["I deposit 100", "I withdraw 40"]), live_examples(&doc, &plan1));
    let merged = OathBaseline {
        paragraphs: strings(&["I deposit 100", "I withdraw 40"]),
    };
    assert!(detect_drift(Some(&merged), &doc, &plan1).is_empty());
    assert!(new_examples(Some(&merged), &doc, &plan1).is_empty());
}

#[test]
fn deleting_one_step_def_of_a_merged_example_drifts_only_the_now_prose_paragraph() {
    let source = "I deposit 100.\n\nI withdraw 40.";
    let doc = parse("w.md", source);
    let baseline =
        derive_oath_baseline(&doc, &plan(&doc, &deposit_withdraw_reg(true), &empty_workspace()));
    // The deposit step is gone: its paragraph becomes prose, splitting the
    // example. The withdraw paragraph is still live; the deposit one drifts.
    let drift = detect_drift(
        Some(&baseline),
        &doc,
        &plan(&doc, &deposit_withdraw_reg(false), &empty_workspace()),
    );
    assert_eq!(vec!["I deposit 100@1".to_string()], bare(&drift));
}

#[test]
fn drift_message_names_the_paragraph() {
    let d = Drifted {
        name: "I withdraw 40".to_string(),
        line: 1,
        span: Span::from_offsets("I withdraw 40.", 0, 13),
    };
    assert!(message(&d).contains("I withdraw 40"));
    assert!(!message(&d).trim().is_empty());
}

// ---- Pruning baselines for oaths that no longer exist (#70) ----

// A lock carrying two oaths, one of which the docs globs no longer match — the
// state a deleted or moved .md leaves behind.
fn lock_with_stale_path() -> String {
    let source = "I withdraw 40.";
    let doc = parse("w.md", source);
    let baseline = derive_oath_baseline(&doc, &plan(&doc, &reg(true), &empty_workspace()));
    let mut oaths = BTreeMap::new();
    oaths.insert("varar/w.md".to_string(), baseline.clone());
    oaths.insert("w.md".to_string(), baseline);
    stringify_lock_file(&LockFile { version: 3, oaths })
}

fn keep(paths: &[&str]) -> Vec<String> {
    paths.iter().map(|p| (*p).to_string()).collect()
}

#[test]
fn prune_lock_file_keeps_only_the_paths_it_is_given() {
    let lock = parse_lock_file(&lock_with_stale_path()).unwrap();
    let pruned = prune_lock_file(&lock, &keep(&["varar/w.md"]));
    assert_eq!(pruned.oaths.keys().collect::<Vec<_>>(), vec!["varar/w.md"]);
}

#[test]
fn prune_lock_file_is_a_no_op_when_every_path_is_still_live() {
    let lock = parse_lock_file(&lock_with_stale_path()).unwrap();
    assert_eq!(prune_lock_file(&lock, &keep(&["varar/w.md", "w.md"])), lock);
}

#[test]
fn prune_reports_stale_paths_without_update_and_does_not_write() {
    let mut store = MemoryStore {
        contents: Some(lock_with_stale_path()),
    };
    let before = store.contents.clone();

    assert_eq!(prune_baselines(&mut store, &keep(&["varar/w.md"]), false), vec!["w.md"]);
    // Reporting is not deleting: nothing is removed behind the author's back.
    assert_eq!(store.contents, before);
}

#[test]
fn prune_drops_stale_paths_under_update() {
    let mut store = MemoryStore {
        contents: Some(lock_with_stale_path()),
    };

    assert_eq!(prune_baselines(&mut store, &keep(&["varar/w.md"]), true), vec!["w.md"]);
    let lock = parse_lock_file(&store.contents.unwrap()).unwrap();
    assert_eq!(lock.oaths.keys().collect::<Vec<_>>(), vec!["varar/w.md"]);
}

#[test]
fn prune_leaves_a_lock_with_no_stale_paths_untouched() {
    let mut store = MemoryStore {
        contents: Some(lock_with_stale_path()),
    };
    let before = store.contents.clone();

    assert!(prune_baselines(&mut store, &keep(&["varar/w.md", "w.md"]), true).is_empty());
    // Byte-identical, not merely equivalent — an unnecessary rewrite would show
    // up as a spurious diff in every consumer's working tree.
    assert_eq!(store.contents, before);
}

#[test]
fn prune_is_a_no_op_when_there_is_no_baseline_yet() {
    let mut store = MemoryStore::default();
    assert!(prune_baselines(&mut store, &keep(&["varar/w.md"]), true).is_empty());
    assert_eq!(store.contents, None);
}

// ---- Consumed sections (ADR 0016) are neither live nor drifted (#117) -------

fn market_reg(with_buy: bool) -> Registry {
    let r = add_step(
        &create_registry(),
        "the market is open",
        "steps.ts",
        1,
        Handler::noop(),
        Some(StepKind::Stimulus),
    )
    .unwrap();
    if with_buy {
        add_step(&r, "I buy {int} shares", "steps.ts", 2, Handler::noop(), Some(StepKind::Stimulus))
            .unwrap()
    } else {
        r
    }
}

const HOISTED: &str = "## The market\n\nNow the market is open.\n\n## Buying\n\n[The market](#the-market)\n\nI buy 3 shares.\n";

// Plans `source` against a workspace of just itself, so a same-file reference
// consumes its section.
fn plan_in_own_workspace(source: &str, r: &Registry) -> ExecutionPlan {
    let doc = parse("m.md", source);
    plan(&doc, r, &build_workspace(std::slice::from_ref(&doc)))
}

#[test]
fn hoisting_setup_into_a_same_file_referenced_section_is_not_drift() {
    let before = "## Buying\n\nNow the market is open. I buy 3 shares.\n";
    let before_doc = parse("m.md", before);
    let baseline =
        derive_oath_baseline(&before_doc, &plan_in_own_workspace(before, &market_reg(true)));
    let doc = parse("m.md", HOISTED);
    // The old paragraph's closest match is now the consumed setup sentence: it
    // still runs, spliced in at the reference, so nothing drifted.
    let p = plan_in_own_workspace(HOISTED, &market_reg(true));
    assert!(detect_drift(Some(&baseline), &doc, &p).is_empty());
}

#[test]
fn a_consumed_section_is_not_recorded_as_when_the_whole_file_is_referenced() {
    let doc = parse("m.md", HOISTED);
    let p = plan_in_own_workspace(HOISTED, &market_reg(true));
    let sliced: Vec<&str> = p
        .consumed
        .iter()
        .map(|s| &HOISTED[s.start_offset..s.end_offset])
        .collect();
    assert_eq!(sliced, vec!["Now the market is open."]);
    assert_eq!(live_examples(&doc, &p), strings(&["[The market](#the-market)", "I buy 3 shares"]));
}

#[test]
fn a_paragraph_outside_the_consumed_section_still_drifts() {
    let doc = parse("m.md", HOISTED);
    let baseline = derive_oath_baseline(&doc, &plan_in_own_workspace(HOISTED, &market_reg(true)));
    let p = plan_in_own_workspace(HOISTED, &market_reg(false));
    let drift = detect_drift(Some(&baseline), &doc, &p);
    assert_eq!(bare(&drift), vec!["I buy 3 shares@9".to_string()]);
}

// ---- New examples: the inverse of drift (#120) ------------------------------

fn sensor_reg(expression: &str) -> Registry {
    add_step(&create_registry(), expression, "steps.ts", 1, Handler::noop(), Some(StepKind::Sensor))
        .unwrap()
}

const CAPTURE: &str = "A buyer pays once. When the payment is captured, each owner is due their share.\n\n\
                       Maya pays, and the payment should be captured.\n";

#[test]
fn a_rename_that_turns_explanation_into_an_example_reports_it_as_new() {
    let doc = parse("t.md", CAPTURE);
    let before = sensor_reg("the payment should be captured");
    let baseline = derive_oath_baseline(&doc, &plan(&doc, &before, &empty_workspace()));
    assert_eq!(baseline.paragraphs, strings(&["Maya pays, and the payment should be captured"]));
    // Renamed to read as a claim. The example itself no longer matches (that is
    // drift), and the intro paragraph now does — nobody edited it.
    let after = sensor_reg("the payment is captured");
    assert_eq!(
        new_examples(Some(&baseline), &doc, &plan(&doc, &after, &empty_workspace())),
        vec![NewExample {
            text: "A buyer pays once. When the payment is captured, each owner is due their share"
                .to_string(),
            line: 1,
        }]
    );
}

#[test]
fn an_example_the_baseline_already_knows_even_reworded_is_not_new() {
    let doc = parse("w.md", "I withdraw 40.");
    let baseline = OathBaseline {
        paragraphs: strings(&["I withdraw 41"]),
    };
    assert!(new_examples(Some(&baseline), &doc, &plan_of("I withdraw 40.", &reg(true))).is_empty());
}

#[test]
fn nothing_is_new_on_a_first_run_when_there_is_no_baseline() {
    let doc = parse("w.md", "I withdraw 40.");
    assert!(new_examples(None, &doc, &plan_of("I withdraw 40.", &reg(true))).is_empty());
}

#[test]
fn the_new_example_notice_names_the_oath_line_and_paragraph() {
    let example = NewExample {
        text: "When the payment is captured".to_string(),
        line: 1,
    };
    assert_eq!(
        new_example_notice("varar/t.md", &example),
        "varar: varar/t.md:1 became an example: \"When the payment is captured\" \u{2014} if that sentence is explanation, reword it so it matches no step"
    );
}

#[test]
fn reconcile_reports_new_examples_only_when_it_rewrites_the_baseline() {
    let mut store = MemoryStore::default();
    let doc = parse("t.md", CAPTURE);
    let before = sensor_reg("the payment should be captured");
    let first =
        reconcile_drift(&mut store, "t.md", &doc, &plan(&doc, &before, &empty_workspace()), false);
    assert!(first.new_examples.is_empty(), "a first run reports nothing new");
    let after = sensor_reg("the payment is captured");
    // The rename drifts the old example, so a plain run writes nothing — and reports nothing.
    let gated =
        reconcile_drift(&mut store, "t.md", &doc, &plan(&doc, &after, &empty_workspace()), false);
    assert_eq!(gated.drifts.len(), 1);
    assert!(gated.new_examples.is_empty());
    // Accepting it rewrites the baseline, and that is when the new example shows.
    let accepted =
        reconcile_drift(&mut store, "t.md", &doc, &plan(&doc, &after, &empty_workspace()), true);
    assert_eq!(
        accepted
            .new_examples
            .iter()
            .map(|e| e.line)
            .collect::<Vec<_>>(),
        vec![1]
    );
}
