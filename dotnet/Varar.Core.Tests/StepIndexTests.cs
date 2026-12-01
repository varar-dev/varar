using System.Collections.Immutable;
using Varar.Core;
using Xunit;

namespace Varar.Core.Tests;

// Translated from step-index.test.ts.
public class StepIndexTests
{
    private static Registry RegistryOf(params string[] expressions)
    {
        var r = Registry.Create();
        for (int i = 0; i < expressions.Length; i++)
        {
            r = Registry.AddStep(r, new StepInput(expressions[i], "steps.cs", i + 1, (_, _) => null));
        }

        return r;
    }

    private static string[] Keywords(string expression) => [.. RegistryOf(expression).Steps[0].Scan.Keywords];

    // Everything a hit says except the step registration itself, so a failure prints something
    // readable.
    private static List<(string Expression, int Start, int End, List<Value> Args, List<ParamSpan> ParamSpans)> Summary(
        string sentence,
        Registry registry,
        bool indexed)
    {
        var index = indexed ? StepIndex.Create(registry.Steps) : null;
        return [.. Matcher.FindHits(sentence, registry, index)
            .Select(h => (h.Expression, h.MatchStart, h.MatchEnd, h.Args.ToList(), h.ParamSpans.ToList()))];
    }

    [Fact]
    public void AKeywordIsALiteralWordWithLiteralTextOnBothSidesOfIt()
    {
        // `I` opens the match and `cukes` closes it: either could be the tail or head of a longer
        // word in the sentence. `have` cannot.
        Assert.Equal(["have"], Keywords("I have {int} cukes"));
        Assert.Equal(["balance", "of", "is"], Keywords("the balance of {word} is {int} euros"));
    }

    [Fact]
    public void AWordTouchingAParameterIsNotAKeyword()
    {
        // `{int}kg` matches inside `5kg`, where the sentence's word is `5kg`.
        Assert.Equal(["weighs", "net"], Keywords("it weighs {int}kg net today"));
    }

    [Fact]
    public void OptionalAndAlternativeTextIsNotAKeywordNorIsTheWordItIsAttachedTo()
    {
        Assert.Equal(["have", "in", "my"], Keywords("I have {int} cucumber(s) in my belly"));
        Assert.Equal(["see", "a", "light", "on", "the"], Keywords("I see a red/green light on the wall"));
    }

    [Fact]
    public void AnExpressionWithNoInteriorWordHasNoKeywords()
    {
        Assert.Empty(Keywords("logout"));
        Assert.Empty(Keywords("{int} cukes"));
        Assert.Empty(Keywords("{word} {word}"));
    }

    [Fact]
    public void AnEscapedCharacterIsReadAsTheLiteralItStandsFor()
    {
        // `\{` is a literal brace, so `x` has literal text on both sides.
        Assert.Equal(["x"], Keywords(@"set \{ x \} now"));
    }

    [Fact]
    public void AnExpressionWithALoneSurrogateIsRejectedAtRegistration()
    {
        // Cucumber.CucumberExpressions reads an expression by code point and rejects a lone
        // surrogate, so the reference's rule that a word next to one is not a keyword (it could
        // pair with a surrogate the parameter matches) never comes into play here. StepIndex
        // keeps that rule anyway, to stay a line-for-line port of step-index.ts.
        Assert.ThrowsAny<ArgumentException>(() => RegistryOf("x a b\uD83D{word} y"));
    }

    [Fact]
    public void AStepIsFiledUnderTheKeywordFewestOtherStepsShare()
    {
        var registry = RegistryOf(
            "the user opens the page {word}",
            "the user closes the page {word}",
            "logout");
        var index = StepIndex.Create(registry.Steps);
        Assert.Equal(["closes", "opens"], index.ByKeyword.Keys.Order(StringComparer.Ordinal));
        Assert.Equal([0], index.ByKeyword["opens"]);
        Assert.Equal([1], index.ByKeyword["closes"]);
        Assert.Equal([2], index.Unindexed);
    }

    [Fact]
    public void OnlyStepsSharingAWordWithTheSentenceAreCandidatesInRegistrationOrder()
    {
        var registry = RegistryOf(
            "logout",
            "the user opens the page {word}",
            "the user closes the page {word}",
            "the page {word} is open now");
        var index = StepIndex.Create(registry.Steps);
        Assert.Equal([0, 3], index.Candidates(registry.Steps, "Then the page home is open now."));
        Assert.Equal([0], index.Candidates(registry.Steps, "Nothing relevant here."));
    }

    [Fact]
    public void AStepIsACandidateOnlyWhenTheSentenceHasAllOfItsKeywords()
    {
        var registry = RegistryOf("the zebra crosses the road {int} times");
        var index = StepIndex.Create(registry.Steps);

        // Filed under one rare word; the sentence has it but not the others.
        Assert.Empty(index.Candidates(registry.Steps, "A zebra and a road."));
    }

    // The index must never change what matches. Every expression here pokes at a way it could: a
    // word glued to a parameter, an optional, an alternation, an escape, case, non-ASCII words, an
    // expression that is a substring of a longer word, and expressions with no words at all.
    private static readonly string[] Expressions =
    [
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
        @"set \{ x \} now",
        "I greet {string} twice over",
        "the café serves {int} crêpes à la carte",
        "the price is {float} € per 😀 unit sold",
        "{word} likes {word}",
        "the book {emph} is on loan",
        "flight {airport} to {airport} is delayed",
        "a_b under_score c_d",
    ];

    private static readonly string[] SentencesUnderTest =
    [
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
        string.Empty,
        "   ",
    ];

    [Fact]
    public void FindHitsFindsTheSameHitsWithTheIndexAsByTryingEveryStep()
    {
        var registry = Registry.DefineParameterType(Registry.Create(), new ParameterTypeInput("airport", "[A-Z]{3}"));
        for (int i = 0; i < Expressions.Length; i++)
        {
            registry = Registry.AddStep(registry, new StepInput(Expressions[i], "steps.cs", i + 1, (_, _) => null));
        }

        int total = 0;
        foreach (var sentence in SentencesUnderTest)
        {
            var tried = Summary(sentence, registry, indexed: false);
            var indexed = Summary(sentence, registry, indexed: true);
            Assert.Equal(tried.Count, indexed.Count);
            for (int i = 0; i < tried.Count; i++)
            {
                Assert.Equal(tried[i].Expression, indexed[i].Expression);
                Assert.Equal(tried[i].Start, indexed[i].Start);
                Assert.Equal(tried[i].End, indexed[i].End);
                Assert.Equal(tried[i].Args, indexed[i].Args);
                Assert.Equal(tried[i].ParamSpans, indexed[i].ParamSpans);
            }

            total += tried.Count;
        }

        // Guard the test itself: the sentences must actually exercise the steps.
        Assert.True(total > SentencesUnderTest.Length, $"only {total} hits");
    }

    // The scaling this exists for, counted rather than timed so it holds on a busy machine: with
    // hundreds of steps, a sentence is tried against the few that share a word with it, not
    // against all of them (varar-dev/varar#130).
    [Fact]
    public void ASentenceIsTriedAgainstAHandfulOfStepsHoweverManyAreRegistered()
    {
        string[] nouns = ["invoice", "order", "user", "basket", "ledger", "account", "ticket", "report"];
        string[] verbs = ["is created with", "receives", "is charged", "is refunded", "shows", "rejects"];
        var expressions = Enumerable.Range(0, 600)
            .Select(i => $"the {nouns[i % nouns.Length]} {verbs[i % verbs.Length]} {{int}} of kind{i} for {{string}}")
            .ToArray();
        var registry = RegistryOf(expressions);
        var index = StepIndex.Create(registry.Steps);

        const string sentence = "Given the report receives 3 of kind7 for \"Anna\".";
        Assert.Equal([7], index.Candidates(registry.Steps, sentence));
        Assert.Equal([expressions[7]], Matcher.FindHits(sentence, registry, index).Select(h => h.Expression));
        Assert.Empty(index.Candidates(registry.Steps, "Narration that matches nothing."));
    }
}
