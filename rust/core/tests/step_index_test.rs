//! Port of `step-index.test.ts`.

use std::collections::HashMap;
use std::rc::Rc;
use varar_core::handler::Handler;
use varar_core::matcher::{ParamSpan, find_hits, find_hits_indexed};
use varar_core::registry::{Registry, add_step, create_registry, define_parameter_type};
use varar_core::step_index::{candidate_steps, create_step_index};
use varar_core::value::Value;

fn registry_of(expressions: &[&str]) -> Registry {
    expressions
        .iter()
        .enumerate()
        .fold(create_registry(), |registry, (i, expression)| {
            add_step(&registry, expression, "steps.rs", i + 1, Handler::noop(), None).unwrap()
        })
}

fn keywords(expression: &str) -> Vec<String> {
    registry_of(&[expression]).steps[0].scan.keywords.clone()
}

// Everything a hit says except the step registration itself, so a failure
// prints something readable.
type Summary = (String, usize, usize, Vec<Value>, Vec<ParamSpan>);

fn summary(sentence: &str, registry: &Registry, indexed: bool) -> Vec<Summary> {
    let hits = if indexed {
        find_hits_indexed(sentence, registry, &create_step_index(&registry.steps))
    } else {
        find_hits(sentence, registry)
    };
    hits.into_iter()
        .map(|h| (h.expression, h.match_start, h.match_end, h.args, h.param_spans))
        .collect()
}

#[test]
fn a_keyword_is_a_literal_word_with_literal_text_on_both_sides_of_it() {
    // `I` opens the match and `cukes` closes it: either could be the tail or
    // head of a longer word in the sentence. `have` cannot.
    assert_eq!(vec!["have"], keywords("I have {int} cukes"));
    assert_eq!(vec!["balance", "of", "is"], keywords("the balance of {word} is {int} euros"));
}

#[test]
fn a_word_touching_a_parameter_is_not_a_keyword() {
    // `{int}kg` matches inside `5kg`, where the sentence's word is `5kg`.
    assert_eq!(vec!["weighs", "net"], keywords("it weighs {int}kg net today"));
}

#[test]
fn optional_and_alternative_text_is_not_a_keyword_nor_is_the_word_it_is_attached_to() {
    assert_eq!(vec!["have", "in", "my"], keywords("I have {int} cucumber(s) in my belly"));
    assert_eq!(
        vec!["see", "a", "light", "on", "the"],
        keywords("I see a red/green light on the wall")
    );
}

#[test]
fn an_expression_with_no_interior_word_has_no_keywords() {
    assert!(keywords("logout").is_empty());
    assert!(keywords("{int} cukes").is_empty());
    assert!(keywords("{word} {word}").is_empty());
}

#[test]
fn an_escaped_character_is_read_as_the_literal_it_stands_for() {
    // `\{` is a literal brace, so `x` has literal text on both sides.
    assert_eq!(vec!["x"], keywords("set \\{ x \\} now"));
}

#[test]
fn a_step_is_filed_under_the_keyword_fewest_other_steps_share() {
    let registry = registry_of(&[
        "the user opens the page {word}",
        "the user closes the page {word}",
        "logout",
    ]);
    let index = create_step_index(&registry.steps);
    assert_eq!(
        HashMap::from([
            ("opens".to_string(), vec![0]),
            ("closes".to_string(), vec![1])
        ]),
        index.by_keyword
    );
    assert_eq!(vec![2], index.unindexed);
}

#[test]
fn only_steps_sharing_a_word_with_the_sentence_are_candidates_in_registration_order() {
    let registry = registry_of(&[
        "logout",
        "the user opens the page {word}",
        "the user closes the page {word}",
        "the page {word} is open now",
    ]);
    let index = create_step_index(&registry.steps);
    assert_eq!(
        vec![0, 3],
        candidate_steps(&index, &registry.steps, "Then the page home is open now.")
    );
    assert_eq!(vec![0], candidate_steps(&index, &registry.steps, "Nothing relevant here."));
}

#[test]
fn a_step_is_a_candidate_only_when_the_sentence_has_all_of_its_keywords() {
    let registry = registry_of(&["the zebra crosses the road {int} times"]);
    let index = create_step_index(&registry.steps);
    // Filed under one rare word; the sentence has it but not the others.
    assert!(candidate_steps(&index, &registry.steps, "A zebra and a road.").is_empty());
}

// The index must never change what matches. Every expression here pokes at a
// way it could: a word glued to a parameter, an optional, an alternation, an
// escape, case, non-ASCII words, an expression that is a substring of a longer
// word, and expressions with no words at all. (`{float}` is not a built-in of
// this port, so the price is a `{word}`.)
const EXPRESSIONS: [&str; 18] = [
    "I have {int} cukes",
    "I have {int} cucumber(s) in my belly",
    "I have 5 cukes",
    "it weighs {int}kg net today",
    "{int}kg",
    "log in",
    "logout",
    "I see a red/green light on the wall",
    "the Balance is {int}",
    "the balance is {int}",
    "set \\{ x \\} now",
    "I greet {string} twice over",
    "the café serves {int} crêpes à la carte",
    "the price is {word} € per 😀 unit sold",
    "{word} likes {word}",
    "the book {emph} is on loan",
    "flight {airport} to {airport} is delayed",
    "a_b under_score c_d",
];

const SENTENCES: [&str; 23] = [
    "Given I have 5 cukes.",
    "I have 5 cukes and I have 7 cucumbers in my belly",
    "I have 1 cucumber in my belly",
    "XI have 5 cukesY",
    "it weighs 5kg net today, about 12kg",
    "blog in here, then log in, then logout and logouts",
    "I see a red light on the wall",
    "I see a green light on the wall",
    "I see a blue light on the wall",
    "the Balance is 3 and the balance is 4",
    "THE BALANCE IS 5",
    "set { x } now",
    "I greet \"you. and me\" twice over",
    "the café serves 3 crêpes à la carte",
    "the cafe serves 3 crepes a la carte",
    "the price is 1.5 € per 😀 unit sold",
    "Anna likes Bob",
    "the book *Emma* is on loan",
    "flight LHR to CDG is delayed",
    "a_b under_score c_d",
    "have",
    "",
    "   ",
];

#[test]
fn find_hits_finds_the_same_hits_with_the_index_as_by_trying_every_step() {
    let mut registry = define_parameter_type(
        &create_registry(),
        "airport",
        "[A-Z]{3}",
        Rc::new(|groups: &[&str]| Value::from(groups[0])),
    )
    .unwrap();
    for (i, expression) in EXPRESSIONS.iter().enumerate() {
        registry =
            add_step(&registry, expression, "steps.rs", i + 1, Handler::noop(), None).unwrap();
    }
    let mut total = 0;
    for sentence in SENTENCES {
        let tried = summary(sentence, &registry, false);
        assert_eq!(tried, summary(sentence, &registry, true), "{sentence}");
        total += tried.len();
    }
    // Guard the test itself: the sentences must actually exercise the steps.
    assert!(total > SENTENCES.len(), "only {total} hits");
}

// The scaling this exists for, counted rather than timed so it holds on a busy
// machine: with hundreds of steps, a sentence is tried against the few that
// share a word with it, not against all of them (varar-dev/varar#130).
#[test]
fn a_sentence_is_tried_against_a_handful_of_steps_however_many_are_registered() {
    let nouns = [
        "invoice", "order", "user", "basket", "ledger", "account", "ticket", "report",
    ];
    let verbs = [
        "is created with",
        "receives",
        "is charged",
        "is refunded",
        "shows",
        "rejects",
    ];
    let expressions: Vec<String> = (0..600)
        .map(|i| {
            format!(
                "the {} {} {{int}} of kind{i} for {{string}}",
                nouns[i % nouns.len()],
                verbs[i % verbs.len()]
            )
        })
        .collect();
    let registry = registry_of(&expressions.iter().map(String::as_str).collect::<Vec<_>>());
    let index = create_step_index(&registry.steps);

    let sentence = "Given the report receives 3 of kind7 for \"Anna\".";
    assert_eq!(vec![7], candidate_steps(&index, &registry.steps, sentence));
    assert_eq!(
        vec![expressions[7].clone()],
        find_hits_indexed(sentence, &registry, &index)
            .into_iter()
            .map(|h| h.expression)
            .collect::<Vec<_>>()
    );
    assert!(candidate_steps(&index, &registry.steps, "Narration that matches nothing.").is_empty());
}
