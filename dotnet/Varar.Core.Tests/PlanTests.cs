using System.Collections.Immutable;
using System.Linq;
using Varar.Core;
using Xunit;

namespace Varar.Core.Tests;

// Example boundaries (ADR 0012, ADR 0022): mirrors the plan.test.ts additions.
public class PlanTests
{
    private static Registry Reg()
    {
        var r = Registry.Create();
        r = Registry.AddStep(r, new StepInput("I have {int} in my account", "steps.cs", 1, (_, _) => null, StepKind.Stimulus));
        r = Registry.AddStep(r, new StepInput("I withdraw {int}", "steps.cs", 2, (_, _) => null, StepKind.Stimulus));
        r = Registry.AddStep(r, new StepInput("I should have {int} left", "steps.cs", 3, (_, _) => null, StepKind.Stimulus));
        return r;
    }

    private static ExecutionPlan PlanFor(string source, Registry registry) =>
        Plan.Run(Parse.Run("m.md", source), registry, Reference_.EmptyWorkspace());

    private static string[][] StepTexts(ExecutionPlan plan) =>
        plan.Examples.Select(e => e.Steps.Select(s => s.Text).ToArray()).ToArray();

    [Fact]
    public void ConsecutiveMatchingParagraphsAreAnExampleEach()
    {
        const string source = "I have 100 in my account.\n\nI withdraw 40.\n\nI should have 60 left.";
        var plan = PlanFor(source, Reg());
        Assert.Equal(
            new[]
            {
                new[] { "I have 100 in my account" },
                new[] { "I withdraw 40" },
                new[] { "I should have 60 left" },
            },
            StepTexts(plan));
        Assert.Equal(
            new[] { "I have 100 in my account", "I withdraw 40", "I should have 60 left" },
            plan.Examples.Select(e => e.Name).ToArray());
    }

    [Fact]
    public void TheItemsOfAListAreTheStepsOfOneExample()
    {
        const string source = "- I have 100 in my account.\n- I withdraw 40.\n- I should have 60 left.";
        var plan = PlanFor(source, Reg());
        Assert.Single(plan.Examples);
        Assert.Equal(
            new[] { "I have 100 in my account", "I withdraw 40", "I should have 60 left" },
            plan.Examples[0].Steps.Select(s => s.Text).ToArray());

        // The key is the first matching item's text; with no heading, the name is its first
        // sentence.
        Assert.Equal("I have 100 in my account", plan.Examples[0].Key);
        Assert.Equal("I have 100 in my account", plan.Examples[0].Name);
    }

    [Fact]
    public void AListAfterAMatchingParagraphStartsANewExampleAndSoDoesAParagraphAfterAList()
    {
        const string source =
            "I have 100 in my account.\n\n- I withdraw 40.\n- I should have 60 left.\n\nI withdraw 40.";
        Assert.Equal(
            new[]
            {
                new[] { "I have 100 in my account" },
                new[] { "I withdraw 40", "I should have 60 left" },
                new[] { "I withdraw 40" },
            },
            StepTexts(PlanFor(source, Reg())));
    }

    [Fact]
    public void AMatchingParagraphAfterATableOrADocStringContinuesTheExample()
    {
        const string table = "I have 100 in my account.\n\n| a |\n| - |\n| 1 |\n\nI withdraw 40.";
        const string fence = "I have 100 in my account.\n\n```\ntext\n```\n\nI withdraw 40.";
        foreach (var source in new[] { table, fence })
        {
            Assert.Equal(
                new[] { new[] { "I have 100 in my account", "I withdraw 40" } },
                StepTexts(PlanFor(source, Reg())));
        }
    }

    [Fact]
    public void OnlyTheParagraphStraightAfterATableContinuesTheExample()
    {
        const string source =
            "I have 100 in my account.\n\n| a |\n| - |\n| 1 |\n\nI withdraw 40.\n\nI should have 60 left.";
        Assert.Equal(
            new[]
            {
                new[] { "I have 100 in my account", "I withdraw 40" },
                new[] { "I should have 60 left" },
            },
            StepTexts(PlanFor(source, Reg())));
    }

    // ---- Names and keys (ADR 0017) ----

    private static string[] Names(string source) =>
        [.. PlanFor(source, Reg()).Examples.Select(ex => ex.Name)];

    [Fact]
    public void TheKeyIsTheWholeParagraphAndTheNameItsOnlyHeading()
    {
        var ex = Assert.Single(PlanFor(
            "# Withdrawing\n\nI have 100 in my account. I withdraw 40. I should have 60 left.",
            Reg()).Examples);
        Assert.Equal("I have 100 in my account. I withdraw 40. I should have 60 left", ex.Key);
        Assert.Equal("Withdrawing", ex.Name);
    }

    [Fact]
    public void WithNoHeadingTheNameIsTheKeysFirstSentence()
    {
        var ex = Assert.Single(PlanFor("It was a dark night. I withdraw 40. Nobody was watching.", Reg()).Examples);
        Assert.Equal("It was a dark night. I withdraw 40. Nobody was watching", ex.Key);
        Assert.Equal("It was a dark night", ex.Name);
    }

    [Fact]
    public void HardLineBreaksCollapseToSingleSpacesInTheKey() =>
        Assert.Equal(
            "I withdraw 40. I should have 60 left",
            PlanFor("I withdraw 40.\nI should have 60 left.", Reg()).Examples[0].Key);

    [Fact]
    public void AnExampleAloneUnderItsHeadingIsNamedByTheHeading() =>
        Assert.Equal(["Withdrawing"], Names("# Bank\n\n## Withdrawing\n\nI withdraw 40."));

    [Fact]
    public void ExamplesSharingAHeadingAreNamedHeadingAndFirstSentence() =>
        Assert.Equal(
            ["Withdrawing › I withdraw 40", "Withdrawing › I withdraw 10"],
            Names("## Withdrawing\n\nI withdraw 40. I should have 60 left.\n\n---\n\nI withdraw 10."));

    [Fact]
    public void NamesThatAreStillEqualAreNumberedInDocumentOrder()
    {
        Assert.Equal(
            ["Twice › I withdraw 40", "Twice › I withdraw 40 (2)", "Twice › I withdraw 40 (3)"],
            Names("## Twice\n\nI withdraw 40.\n\n---\n\nI withdraw 40.\n\n---\n\nI withdraw 40."));
        Assert.Equal(["I withdraw 40", "I withdraw 40 (2)"], Names("I withdraw 40.\n\n---\n\nI withdraw 40."));
    }

    [Fact]
    public void TheSameHeadingTextUnderDifferentParentsSharesNoGroup() =>
        Assert.Equal(
            ["Withdrawing", "Withdrawing (2)"],
            Names("# Cash\n\n## Withdrawing\n\nI withdraw 40.\n\n# Card\n\n## Withdrawing\n\nI withdraw 10."));

    [Fact]
    public void AThematicBreakBetweenMatchingParagraphsSplitsThemIntoTwoExamples()
    {
        const string source = "I have 100 in my account.\n\n---\n\nI withdraw 40.";
        var plan = PlanFor(source, Reg());
        Assert.Equal(2, plan.Examples.Length);
        Assert.Equal(new[] { new[] { "I have 100 in my account" }, new[] { "I withdraw 40" } }, StepTexts(plan));
    }

    [Fact]
    public void AHeadingBetweenMatchingParagraphsSplitsThemIntoTwoExamples()
    {
        const string source = "I have 100 in my account.\n\n## Next\n\nI withdraw 40.";
        var plan = PlanFor(source, Reg());
        Assert.Equal(2, plan.Examples.Length);
        Assert.Equal(new[] { "Next" }, plan.Examples[1].ScopeStack);
    }

    [Fact]
    public void AProseParagraphBetweenMatchingParagraphsSplitsTheExample()
    {
        const string source = "I have 100 in my account.\n\nJust explaining what happens next.\n\nI withdraw 40.";
        var plan = PlanFor(source, Reg());
        Assert.Equal(2, plan.Examples.Length);
        Assert.Equal(new[] { new[] { "I have 100 in my account" }, new[] { "I withdraw 40" } }, StepTexts(plan));
    }

    [Fact]
    public void LeadingAndTrailingProseDoesNotMergeIntoAnExample()
    {
        const string source = "A preamble that matches nothing.\n\nI withdraw 40.\n\nA closing remark.";
        var plan = PlanFor(source, Reg());
        Assert.Single(plan.Examples);
        Assert.Equal(new[] { "I withdraw 40" }, plan.Examples[0].Steps.Select(s => s.Text).ToArray());
    }

    [Fact]
    public void ConsecutiveListItemsMergeIntoOneExample()
    {
        // Two list items, no delimiter between them → one example, shared state.
        const string source = "# Bullets\n\n- Given I have 100 in my account\n- When I withdraw 40";
        var plan = PlanFor(source, Reg());
        Assert.Single(plan.Examples);
        Assert.Equal(
            new[] { "I have 100 in my account", "I withdraw 40" },
            plan.Examples[0].Steps.Select(s => s.Text).ToArray());
    }

    [Fact]
    public void AmbiguousMatchEmitsADiagnosticAndProducesNoRunnableExample()
    {
        var r = Registry.Create();
        r = Registry.AddStep(r, new StepInput("I have {int} cukes", "a.cs", 1, (_, _) => null, StepKind.Stimulus));
        r = Registry.AddStep(r, new StepInput("I have {float} cukes", "b.cs", 1, (_, _) => null, StepKind.Stimulus));

        var plan = PlanFor("I have 42 cukes.", r);
        Assert.Single(plan.Diagnostics);
        Assert.Equal(DiagnosticCode.AmbiguousMatch, plan.Diagnostics[0].Code);

        // An ambiguous candidate has no runnable step, so it is prose (a delimiter), not an example.
        Assert.Empty(plan.Examples);
    }

    [Fact]
    public void TwoTablesInOneExampleSurviveBlankLines()
    {
        var r = Registry.Create();
        r = Registry.AddStep(r, new StepInput("the following users have been imported", "s.cs", 1, (_, _) => null, StepKind.Stimulus));
        r = Registry.AddStep(r, new StepInput("the following assets have been imported", "s.cs", 2, (_, _) => null, StepKind.Stimulus));

        const string source = "Given the following users have been imported:\n\n" +
            "| email | name |\n| ----- | ---- |\n| a@b.c | Ada  |\n\n" +
            "And the following assets have been imported:\n\n" +
            "| name  |\n| ----- |\n| Moose |";
        var plan = PlanFor(source, r);
        Assert.Single(plan.Examples);
        var ex = plan.Examples[0];
        Assert.Equal(2, ex.Steps.Length);
        Assert.Single(ex.Steps[0].DataTable!.Rows);
        Assert.Single(ex.Steps[1].DataTable!.Rows);
    }

    [Fact]
    public void AnOathThatPlansNoExampleIsReportedOnceAtItsFirstHeading()
    {
        // #220
        var plan = PlanFor("Opening prose.\n\n# Prose\n\nI have 5 cukes in my belly.", Registry.Create());
        var diagnostic = Assert.Single(plan.Diagnostics);
        Assert.Equal(DiagnosticCode.OathWithoutExamples, diagnostic.Code);
        Assert.Equal("oath-without-examples", diagnostic.Code.ToWire());
        Assert.Equal(Severity.Error, diagnostic.Severity);
        Assert.Equal(
            "This oath has no example: no sentence in it matches a step. Write the steps, or leave the file out of the `docs` globs in varar.config.json.",
            diagnostic.Message);
        Assert.Equal((3, 1, 3), (diagnostic.Span.StartLine, diagnostic.Span.StartCol, diagnostic.Span.EndLine));
    }

    [Fact]
    public void AnOathWithNoHeadingIsReportedAtItsFirstParagraphAnEmptyOneAtItsStart()
    {
        static (DiagnosticCode, int, int)[] At(string source) =>
            [.. PlanFor(source, Registry.Create()).Diagnostics.Select(d => (d.Code, d.Span.StartLine, d.Span.EndOffset))];

        Assert.Equal([(DiagnosticCode.OathWithoutExamples, 2, 12)], At("\nJust prose."));
        Assert.Equal([(DiagnosticCode.OathWithoutExamples, 1, 0)], At(string.Empty));
        Assert.Equal(new Span(0, 0, 1, 1, 1, 1), PlanFor(string.Empty, Registry.Create()).Diagnostics[0].Span);
    }

    // ---- #220: an example in which every step is a stimulus checks nothing but that its steps
    // don't throw. ----

    private static Registry Bank()
    {
        static Registry Step(Registry r, string expression, StepKind? kind = null) =>
            Registry.AddStep(r, new StepInput(expression, "bank.steps.cs", 1, (_, _) => null, kind));

        var r = Registry.Create();
        r = Step(r, "{word} deposits {int}", StepKind.Stimulus);
        r = Step(r, "{word} withdraws {int}", StepKind.Stimulus);
        r = Step(r, "{word}'s balance is {int}", StepKind.Sensor);
        r = Step(r, "{word} closes the account");
        r = Step(r, "debtor owes creditor", StepKind.Sensor);
        r = Step(r, "debtor pays creditor", StepKind.Stimulus);
        return r;
    }

    private static ImmutableDictionary<DiagnosticCode, DiagnosticLevel> Level(DiagnosticLevel level) =>
        Diagnostics.NoLevels.Add(DiagnosticCode.ExampleWithoutSensor, level);

    private static Diagnostic[] WithoutSensor(
        string source, ImmutableDictionary<DiagnosticCode, DiagnosticLevel>? levels = null) =>
        [.. Plan.Run(Parse.Run("bank.md", source), Bank(), Reference_.EmptyWorkspace(), levels).Diagnostics
            .Where(d => d.Code == DiagnosticCode.ExampleWithoutSensor)];

    [Fact]
    public void AnExampleInWhichEveryStepIsAStimulusIsAWarningOverTheWholeExample()
    {
        var found = Assert.Single(WithoutSensor("# Bank\n\nAlice deposits 100.\nAlice withdraws 30.\n"));
        Assert.Equal(Severity.Warning, found.Severity);
        Assert.Equal("example-without-sensor", found.Code.ToWire());
        Assert.Equal(
            "This example has no sensor, so it checks nothing but that its steps don't throw. Write a sensor for the outcome it describes.",
            found.Message);
        Assert.Equal(
            (3, 1, 4, 20),
            (found.Span.StartLine, found.Span.StartCol, found.Span.EndLine, found.Span.EndCol));
    }

    [Fact]
    public void TheLevelDecidesOffReportsNothingWarnAWarningErrorAnError()
    {
        const string source = "Alice deposits 100.\n";
        static Severity[] At(DiagnosticLevel level) =>
            [.. WithoutSensor(source, Level(level)).Select(d => d.Severity)];

        Assert.Empty(At(DiagnosticLevel.Off));
        Assert.Equal([Severity.Warning], At(DiagnosticLevel.Warn));
        Assert.Equal([Severity.Error], At(DiagnosticLevel.Error));
        Assert.Equal([Severity.Warning], WithoutSensor(source, Diagnostics.NoLevels).Select(d => d.Severity));
        Assert.Equal([Severity.Warning], WithoutSensor(source).Select(d => d.Severity));
        Assert.Equal(DiagnosticLevel.Warn, Diagnostics.DefaultLevels[DiagnosticCode.ExampleWithoutSensor]);
    }

    [Fact]
    public void AnExampleWithASensorIsNotReportedWhereverTheSensorSits()
    {
        Assert.Empty(WithoutSensor("Alice deposits 100.\nAlice's balance is 70.\n"));
        Assert.Empty(WithoutSensor("Alice's balance is 70.\nAlice deposits 100.\n"));
    }

    [Fact]
    public void EachExampleWithoutASensorIsReportedOnItsOwnInDocumentOrder()
    {
        const string source =
            "Alice deposits 100.\n\n---\n\nBob deposits 5.\nBob's balance is 70.\n\n---\n\nCarol withdraws 1.\n";
        Assert.Equal([1, 10], WithoutSensor(source).Select(d => d.Span.StartLine));
    }

    [Fact]
    public void AnExpectedToFailExampleNeedsNoSensorItsFailureIsTheOutcome() =>
        Assert.Empty(WithoutSensor("Alice withdraws 30.\n\n```error\nInsufficient funds\n```\n"));

    // A step registered without a role settles nothing either way.
    [Fact]
    public void AnExampleHoldingAStepWithNoRoleIsNotReported() =>
        Assert.Empty(WithoutSensor("Alice deposits 100.\nAlice closes the account.\n"));

    // The ambiguous sentence is not planned, and it may be the sensor.
    [Fact]
    public void NoExampleIsReportedWhileTheOathHasAnErrorAtAnyLevel()
    {
        var registry = Registry.AddStep(
            Bank(), new StepInput("Alice's balance is 70", "more.steps.cs", 1, (_, _) => null, StepKind.Sensor));
        const string source = "Alice deposits 100.\nAlice's balance is 70.\n\n---\n\nBob deposits 5.\n";
        var plan = Plan.Run(
            Parse.Run("bank.md", source), registry, Reference_.EmptyWorkspace(), Level(DiagnosticLevel.Error));
        Assert.Equal([DiagnosticCode.AmbiguousMatch], plan.Diagnostics.Select(d => d.Code));
    }

    [Fact]
    public void ItIsReportedAfterEveryOtherDiagnosticOfTheOath()
    {
        const string source = "- Alice deposits 100.\n\n<!-- @slow -->\n- Alice withdraws 30.\n";
        var plan = Plan.Run(Parse.Run("bank.md", source), Bank(), Reference_.EmptyWorkspace());
        Assert.Equal(
            [DiagnosticCode.TagMergesIntoExample, DiagnosticCode.ExampleWithoutSensor],
            plan.Diagnostics.Select(d => d.Code));
    }

    [Fact]
    public void AHeaderBoundTableIsReportedOnceAtItsBindingParagraph()
    {
        const string table = "\n\n| debtor | creditor |\n| --- | --- |\n| Alice | Bob |\n| Bob | Carol |\n";
        Assert.Empty(WithoutSensor($"debtor owes creditor{table}"));
        var span = Assert.Single(WithoutSensor($"debtor pays creditor{table}")).Span;
        Assert.Equal((1, 1, 1, 21), (span.StartLine, span.StartCol, span.EndLine, span.EndCol));
    }
}
