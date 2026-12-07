package core

import (
	"fmt"
	"reflect"
	"testing"
)

// Port of typescript/packages/core/tests/step-index.test.ts.

func registryOf(t *testing.T, expressions ...string) Registry {
	t.Helper()
	r := CreateRegistry()
	for i, expression := range expressions {
		next, err := AddStep(r, expression, "steps.go", i+1, NoopHandler(), nil)
		if err != nil {
			t.Fatalf("add step %q: %v", expression, err)
		}
		r = next
	}
	return r
}

func keywordsOfStep(t *testing.T, expression string) []string {
	t.Helper()
	return registryOf(t, expression).Steps[0].scan.keywords
}

func assertKeywords(t *testing.T, expression string, want ...string) {
	t.Helper()
	got := keywordsOfStep(t, expression)
	if len(got) == 0 && len(want) == 0 {
		return
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("keywords of %q: %q, want %q", expression, got, want)
	}
}

// hitSummary is everything a hit says except the step registration itself, so
// a failure prints something readable.
type hitSummary struct {
	Expression string
	MatchStart int
	MatchEnd   int
	Args       []Value
	ParamSpans []paramSpan
}

func summary(sentence string, registry Registry, indexed bool) []hitSummary {
	var index *stepIndex
	if indexed {
		index = newStepIndex(registry.Steps)
	}
	var out []hitSummary
	for _, h := range findHits(sentence, registry, index) {
		out = append(out, hitSummary{h.expression, h.matchStart, h.matchEnd, h.args, h.paramSpans})
	}
	return out
}

func TestAKeywordIsALiteralWordWithLiteralTextOnBothSidesOfIt(t *testing.T) {
	// `I` opens the match and `cukes` closes it: either could be the tail or
	// head of a longer word in the sentence. `have` cannot.
	assertKeywords(t, "I have {int} cukes", "have")
	assertKeywords(t, "the balance of {word} is {int} euros", "balance", "of", "is")
}

func TestAWordTouchingAParameterIsNotAKeyword(t *testing.T) {
	// `{int}kg` matches inside `5kg`, where the sentence's word is `5kg`.
	assertKeywords(t, "it weighs {int}kg net today", "weighs", "net")
}

func TestOptionalAndAlternativeTextIsNotAKeywordNorIsTheWordItIsAttachedTo(t *testing.T) {
	assertKeywords(t, "I have {int} cucumber(s) in my belly", "have", "in", "my")
	assertKeywords(t, "I see a red/green light on the wall", "see", "a", "light", "on", "the")
	// The Go library's optional runs to the closing parenthesis, across spaces.
	assertKeywords(t, "a (b c) d e f", "d", "e")
}

func TestAnExpressionWithNoInteriorWordHasNoKeywords(t *testing.T) {
	assertKeywords(t, "logout")
	assertKeywords(t, "{int} cukes")
	assertKeywords(t, "{word} {word}")
}

func TestAnEscapeIsNeverReadAsLiteralText(t *testing.T) {
	// step-index.ts reads `\{` as the literal brace it stands for. The Go
	// library (v6) has its own, different escaping, so a chunk holding a
	// backslash is left out rather than guessed at.
	assertKeywords(t, `price is {int} \(approx\) ok`, "is")
}

func TestAStepIsFiledUnderTheKeywordFewestOtherStepsShare(t *testing.T) {
	registry := registryOf(t,
		"the user opens the page {word}",
		"the user closes the page {word}",
		"logout",
	)
	index := newStepIndex(registry.Steps)
	if want := map[string][]int{"opens": {0}, "closes": {1}}; !reflect.DeepEqual(index.byKeyword, want) {
		t.Fatalf("byKeyword: %v, want %v", index.byKeyword, want)
	}
	if !reflect.DeepEqual(index.unindexed, []int{2}) {
		t.Fatalf("unindexed: %v", index.unindexed)
	}
}

func TestOnlyStepsSharingAWordWithTheSentenceAreCandidatesInRegistrationOrder(t *testing.T) {
	registry := registryOf(t,
		"logout",
		"the user opens the page {word}",
		"the user closes the page {word}",
		"the page {word} is open now",
	)
	index := newStepIndex(registry.Steps)
	if got := index.candidates(registry.Steps, "Then the page home is open now."); !reflect.DeepEqual(got, []int{0, 3}) {
		t.Fatalf("candidates: %v", got)
	}
	if got := index.candidates(registry.Steps, "Nothing relevant here."); !reflect.DeepEqual(got, []int{0}) {
		t.Fatalf("candidates: %v", got)
	}
}

func TestAStepIsACandidateOnlyWhenTheSentenceHasAllOfItsKeywords(t *testing.T) {
	registry := registryOf(t, "the zebra crosses the road {int} times")
	index := newStepIndex(registry.Steps)
	// Filed under one rare word; the sentence has it but not the others.
	if got := index.candidates(registry.Steps, "A zebra and a road."); len(got) != 0 {
		t.Fatalf("candidates: %v", got)
	}
}

// The index must never change what matches. Every expression here pokes at a
// way it could: a word glued to a parameter, an optional, an alternation, an
// escape, case, non-ASCII words, an expression that is a substring of a longer
// word, and expressions with no words at all.
var indexExpressions = []string{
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
	`price is {int} \(approx\) ok`,
	"a (b c) d e f",
	"x^y/z w v",
	"I greet {string} twice over",
	"the café serves {int} crêpes à la carte",
	"the café/bar is open",
	"the price is {float} € per 😀 unit sold",
	"{word} likes {word}",
	"the book {emph} is on loan",
	"flight {airport} to {airport} is delayed",
	"a_b under_score c_d",
}

var indexSentences = []string{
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
	`price is 3 \approx\ ok`,
	"price is 3 ok",
	"a b c d e f",
	"a  d e f",
	"x^y w v and x^z w v",
	`I greet "you. and me" twice over`,
	"the café serves 3 crêpes à la carte",
	"the cafe serves 3 crepes a la carte",
	"the bar is open, the café is open",
	"the price is 1.5 € per 😀 unit sold",
	"Anna likes Bob",
	"the book *Emma* is on loan",
	"flight LHR to CDG is delayed",
	"a_b under_score c_d",
	"have",
	"",
	"   ",
}

func TestFindHitsFindsTheSameHitsWithTheIndexAsByTryingEveryStep(t *testing.T) {
	registry, err := DefineParameterType(CreateRegistry(), "airport", "[A-Z]{3}", func(g []string) Value { return StrValue(g[0]) })
	if err != nil {
		t.Fatal(err)
	}
	for i, expression := range indexExpressions {
		next, err := AddStep(registry, expression, "steps.go", i+1, NoopHandler(), nil)
		if err != nil {
			t.Fatalf("add step %q: %v", expression, err)
		}
		registry = next
	}
	total := 0
	for _, sentence := range indexSentences {
		tried := summary(sentence, registry, false)
		if indexed := summary(sentence, registry, true); !reflect.DeepEqual(indexed, tried) {
			t.Fatalf("%q:\nindexed %+v\ntried   %+v", sentence, indexed, tried)
		}
		total += len(tried)
	}
	// Guard the test itself: the sentences must actually exercise the steps.
	if total <= len(indexSentences) {
		t.Fatalf("only %d hits over %d sentences", total, len(indexSentences))
	}
}

// The scaling this exists for, counted rather than timed so it holds on a busy
// machine: with hundreds of steps, a sentence is tried against the few that
// share a word with it, not against all of them (varar-dev/varar#130).
func TestASentenceIsTriedAgainstAHandfulOfStepsHoweverManyAreRegistered(t *testing.T) {
	nouns := []string{"invoice", "order", "user", "basket", "ledger", "account", "ticket", "report"}
	verbs := []string{"is created with", "receives", "is charged", "is refunded", "shows", "rejects"}
	expressions := make([]string, 600)
	for i := range expressions {
		expressions[i] = fmt.Sprintf("the %s %s {int} of kind%d for {string}", nouns[i%len(nouns)], verbs[i%len(verbs)], i)
	}
	registry := registryOf(t, expressions...)
	index := newStepIndex(registry.Steps)

	sentence := `Given the report receives 3 of kind7 for "Anna".`
	if got := index.candidates(registry.Steps, sentence); !reflect.DeepEqual(got, []int{7}) {
		t.Fatalf("candidates: %v", got)
	}
	hits := findHits(sentence, registry, index)
	if len(hits) != 1 || hits[0].expression != expressions[7] {
		t.Fatalf("hits: %+v", hits)
	}
	if got := index.candidates(registry.Steps, "Narration that matches nothing."); len(got) != 0 {
		t.Fatalf("candidates: %v", got)
	}
}
