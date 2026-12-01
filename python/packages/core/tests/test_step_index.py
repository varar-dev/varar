"""Port of typescript/packages/core/tests/step-index.test.ts."""
from __future__ import annotations

import pytest

from varar_core.matcher import find_hits
from varar_core.registry import Registry, add_step, create_registry, define_parameter_type
from varar_core.step_index import candidate_steps, create_step_index


def _noop(*_args: object) -> None:
    pass


def _registry_of(*expressions: str, registry: Registry | None = None) -> Registry:
    registry = registry if registry is not None else create_registry()
    for i, expression in enumerate(expressions):
        registry = add_step(
            registry,
            expression=expression,
            expression_source_file="steps.py",
            expression_source_line=i + 1,
            handler=_noop,
        )
    return registry


def _keywords(expression: str) -> tuple[str, ...]:
    return _registry_of(expression).steps[0].scan.keywords


def _summary(sentence: str, registry: Registry, indexed: bool) -> list[tuple]:
    """Everything a hit says except the step registration itself, so a
    failure prints something readable."""
    index = create_step_index(registry.steps) if indexed else None
    return [
        (h.expression, h.match_start, h.match_end, h.args, h.param_spans)
        for h in find_hits(sentence, registry, index)
    ]


def test_a_keyword_is_a_literal_word_with_literal_text_on_both_sides_of_it() -> None:
    # `I` opens the match and `cukes` closes it: either could be the tail or
    # head of a longer word in the sentence. `have` cannot.
    assert _keywords("I have {int} cukes") == ("have",)
    assert _keywords("the balance of {word} is {int} euros") == ("balance", "of", "is")


def test_a_word_touching_a_parameter_is_not_a_keyword() -> None:
    # `{int}kg` matches inside `5kg`, where the sentence's word is `5kg`.
    assert _keywords("it weighs {int}kg net today") == ("weighs", "net")


def test_optional_and_alternative_text_is_not_a_keyword_nor_is_the_word_it_is_attached_to() -> None:
    assert _keywords("I have {int} cucumber(s) in my belly") == ("have", "in", "my")
    assert _keywords("I see a red/green light on the wall") == ("see", "a", "light", "on", "the")


def test_an_expression_with_no_interior_word_has_no_keywords() -> None:
    assert _keywords("logout") == ()
    assert _keywords("{int} cukes") == ()
    assert _keywords("{word} {word}") == ()


def test_an_escaped_character_is_read_as_the_literal_it_stands_for() -> None:
    # `\{` is a literal brace, so `x` has literal text on both sides.
    assert _keywords("set \\{ x \\} now") == ("x",)


def test_a_step_is_filed_under_the_keyword_fewest_other_steps_share() -> None:
    registry = _registry_of(
        "the user opens the page {word}", "the user closes the page {word}", "logout"
    )
    index = create_step_index(registry.steps)
    assert index.by_keyword == {"opens": (0,), "closes": (1,)}
    assert index.unindexed == (2,)


def test_only_steps_sharing_a_word_with_the_sentence_are_candidates_in_registration_order() -> None:
    registry = _registry_of(
        "logout",
        "the user opens the page {word}",
        "the user closes the page {word}",
        "the page {word} is open now",
    )
    index = create_step_index(registry.steps)
    assert candidate_steps(index, registry.steps, "Then the page home is open now.") == (0, 3)
    assert candidate_steps(index, registry.steps, "Nothing relevant here.") == (0,)


def test_a_step_is_a_candidate_only_when_the_sentence_has_all_of_its_keywords() -> None:
    registry = _registry_of("the zebra crosses the road {int} times")
    index = create_step_index(registry.steps)
    # Filed under one rare word; the sentence has it but not the others.
    assert candidate_steps(index, registry.steps, "A zebra and a road.") == ()


# The index must never change what matches. Every expression here pokes at a
# way it could: a word glued to a parameter, an optional, an alternation, an
# escape, case, non-ASCII words, an expression that is a substring of a longer
# word, and expressions with no words at all.
_EXPRESSIONS = [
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
    "the price is {float} € per 😀 unit sold",
    "{word} likes {word}",
    "the book {emph} is on loan",
    "flight {airport} to {airport} is delayed",
    "a_b under_score c_d",
]

_SENTENCES = [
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
    'I greet "you. and me" twice over',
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
]


@pytest.fixture(scope="module")
def differential_registry() -> Registry:
    registry = define_parameter_type(create_registry(), name="airport", regexp="[A-Z]{3}")
    return _registry_of(*_EXPRESSIONS, registry=registry)


@pytest.mark.parametrize("sentence", _SENTENCES)
def test_find_hits_finds_the_same_hits_with_the_index_as_by_trying_every_step(
    sentence: str, differential_registry: Registry
) -> None:
    assert _summary(sentence, differential_registry, True) == _summary(
        sentence, differential_registry, False
    )


def test_the_differential_sentences_actually_exercise_the_steps(
    differential_registry: Registry,
) -> None:
    # Guard the test above: the sentences must actually match steps.
    total = sum(len(_summary(s, differential_registry, False)) for s in _SENTENCES)
    assert total > len(_SENTENCES)


def test_a_sentence_is_tried_against_a_handful_of_steps_however_many_are_registered() -> None:
    # The scaling this exists for, counted rather than timed so it holds on a
    # busy machine: with hundreds of steps, a sentence is tried against the few
    # that share a word with it, not against all of them (varar-dev/varar#130).
    nouns = ["invoice", "order", "user", "basket", "ledger", "account", "ticket", "report"]
    verbs = ["is created with", "receives", "is charged", "is refunded", "shows", "rejects"]
    expressions = [
        f"the {nouns[i % len(nouns)]} {verbs[i % len(verbs)]} {{int}} of kind{i} for {{string}}"
        for i in range(600)
    ]
    registry = _registry_of(*expressions)
    index = create_step_index(registry.steps)

    sentence = 'Given the report receives 3 of kind7 for "Anna".'
    assert candidate_steps(index, registry.steps, sentence) == (7,)
    assert [h.expression for h in find_hits(sentence, registry, index)] == [expressions[7]]
    assert candidate_steps(index, registry.steps, "Narration that matches nothing.") == ()
