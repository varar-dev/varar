package dev.varar.core;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

/** Port of typescript/packages/core/tests/step-index.test.ts. */
class StepIndexTest {

    private static Registry registryOf(String... expressions) {
        Registry registry = Registry.createRegistry();
        for (int i = 0; i < expressions.length; i++) {
            registry = Registry.addStep(registry, expressions[i], "Steps.java", i + 1, null, null);
        }
        return registry;
    }

    private static List<String> keywords(String expression) {
        return registryOf(expression).steps().get(0).scan().keywords();
    }

    // Everything a hit says except the step registration itself, so a failure prints something
    // readable.
    private record Summary(
            String expression, int matchStart, int matchEnd, List<Object> args, List<Matcher.ParamSpan> paramSpans) {}

    private static List<Summary> summary(String sentence, Registry registry, boolean indexed) {
        StepIndex index = indexed ? StepIndex.create(registry.steps()) : null;
        List<Summary> out = new ArrayList<>();
        for (Matcher.Hit h : Matcher.findHits(sentence, registry, index)) {
            out.add(new Summary(h.expression(), h.matchStart(), h.matchEnd(), h.args(), h.paramSpans()));
        }
        return out;
    }

    @Test
    void aKeywordIsALiteralWordWithLiteralTextOnBothSidesOfIt() {
        // `I` opens the match and `cukes` closes it: either could be the tail or head of a longer
        // word in the sentence. `have` cannot.
        assertEquals(List.of("have"), keywords("I have {int} cukes"));
        assertEquals(List.of("balance", "of", "is"), keywords("the balance of {word} is {int} euros"));
    }

    @Test
    void aWordTouchingAParameterIsNotAKeyword() {
        // `{int}kg` matches inside `5kg`, where the sentence's word is `5kg`.
        assertEquals(List.of("weighs", "net"), keywords("it weighs {int}kg net today"));
    }

    @Test
    void optionalAndAlternativeTextIsNotAKeywordNorIsTheWordItIsAttachedTo() {
        assertEquals(List.of("have", "in", "my"), keywords("I have {int} cucumber(s) in my belly"));
        assertEquals(List.of("see", "a", "light", "on", "the"), keywords("I see a red/green light on the wall"));
    }

    @Test
    void anExpressionWithNoInteriorWordHasNoKeywords() {
        assertEquals(List.of(), keywords("logout"));
        assertEquals(List.of(), keywords("{int} cukes"));
        assertEquals(List.of(), keywords("{word} {word}"));
    }

    @Test
    void anEscapedCharacterIsReadAsTheLiteralItStandsFor() {
        // `\{` is a literal brace, so `x` has literal text on both sides.
        assertEquals(List.of("x"), keywords("set \\{ x \\} now"));
    }

    @Test
    void aWordNextToALoneSurrogateIsNotAKeyword() {
        // A lone surrogate could pair up with whatever a parameter matches beside it.
        assertEquals(List.of("b"), keywords("a \uD83Dx b y\uDE00 c"));
    }

    @Test
    void aRegularExpressionStepHasNoKeywords() {
        assertEquals(List.of(), keywords("^I have (\\d+) cukes in my belly$"));
    }

    @Test
    void aStepIsFiledUnderTheKeywordFewestOtherStepsShare() {
        Registry registry = registryOf("the user opens the page {word}", "the user closes the page {word}", "logout");
        StepIndex index = StepIndex.create(registry.steps());
        // `opens`/`closes` are each one step's; `user`/`the`/`page` are both steps'.
        assertArrayEquals(new int[] {0, 2}, index.candidates(registry.steps(), "the user opens the page home"));
        assertArrayEquals(new int[] {1, 2}, index.candidates(registry.steps(), "the user closes the page home"));
        // Filed under `opens`, so a sentence with every other keyword but not that one skips it.
        assertArrayEquals(new int[] {2}, index.candidates(registry.steps(), "the user the page"));
    }

    @Test
    void onlyStepsSharingAWordWithTheSentenceAreCandidatesInRegistrationOrder() {
        Registry registry = registryOf(
                "logout",
                "the user opens the page {word}",
                "the user closes the page {word}",
                "the page {word} is open now");
        StepIndex index = StepIndex.create(registry.steps());
        assertArrayEquals(new int[] {0, 3}, index.candidates(registry.steps(), "Then the page home is open now."));
        assertArrayEquals(new int[] {0}, index.candidates(registry.steps(), "Nothing relevant here."));
    }

    @Test
    void aStepIsACandidateOnlyWhenTheSentenceHasAllOfItsKeywords() {
        Registry registry = registryOf("the zebra crosses the road {int} times");
        StepIndex index = StepIndex.create(registry.steps());
        // Filed under one rare word; the sentence has it but not the others.
        assertArrayEquals(new int[] {}, index.candidates(registry.steps(), "A zebra and a road."));
    }

    // The index must never change what matches. Every expression here pokes at a way it could: a
    // word glued to a parameter, an optional, an alternation, an escape, case, non-ASCII words, an
    // expression that is a substring of a longer word, and expressions with no words at all.
    private static final List<String> EXPRESSIONS = List.of(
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
            "a_b under_score c_d");

    private static final List<String> SENTENCES = List.of(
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
            "   ");

    @Test
    void findHitsFindsTheSameHitsWithTheIndexAsByTryingEveryStep() {
        Registry registry = Registry.defineParameterType(
                Registry.createRegistry(), "airport", Pattern.compile("[A-Z]{3}"), groups -> groups[0]);
        for (int i = 0; i < EXPRESSIONS.size(); i++) {
            registry = Registry.addStep(registry, EXPRESSIONS.get(i), "Steps.java", i + 1, null, null);
        }
        int total = 0;
        for (String sentence : SENTENCES) {
            List<Summary> tried = summary(sentence, registry, false);
            assertEquals(tried, summary(sentence, registry, true), sentence);
            total += tried.size();
        }
        // Guard the test itself: the sentences must actually exercise the steps.
        assertTrue(total > SENTENCES.size(), "only " + total + " hits");
    }

    // The scaling this exists for, counted rather than timed so it holds on a busy machine: with
    // hundreds of steps, a sentence is tried against the few that share a word with it, not
    // against all of them (varar-dev/varar#130).
    @Test
    void aSentenceIsTriedAgainstAHandfulOfStepsHoweverManyAreRegistered() {
        String[] nouns = {"invoice", "order", "user", "basket", "ledger", "account", "ticket", "report"};
        String[] verbs = {"is created with", "receives", "is charged", "is refunded", "shows", "rejects"};
        String[] expressions = new String[600];
        for (int i = 0; i < expressions.length; i++) {
            expressions[i] = "the " + nouns[i % nouns.length] + " " + verbs[i % verbs.length] + " {int} of kind" + i
                    + " for {string}";
        }
        Registry registry = registryOf(expressions);
        StepIndex index = StepIndex.create(registry.steps());

        String sentence = "Given the report receives 3 of kind7 for \"Anna\".";
        assertArrayEquals(new int[] {7}, index.candidates(registry.steps(), sentence));
        List<String> matched = new ArrayList<>();
        for (Matcher.Hit hit : Matcher.findHits(sentence, registry, index)) matched.add(hit.expression());
        assertEquals(List.of(expressions[7]), matched);
        assertArrayEquals(new int[] {}, index.candidates(registry.steps(), "Narration that matches nothing."));
    }
}
