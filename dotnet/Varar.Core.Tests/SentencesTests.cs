using Varar.Core;
using Xunit;

namespace Varar.Core.Tests;

// Translated from sentences.test.ts.
public class SentencesTests
{
    private static string[] Texts(string text) => [.. Sentences.Split(text).Select(s => s.Text)];

    [Fact]
    public void SplitsAParagraphOnPeriodsQuestionMarksExclamationMarks() =>
        Assert.Equal(["First sentence.", "Second one?", "Third one!"], Texts("First sentence. Second one? Third one!"));

    [Fact]
    public void KeepsOffsetsRelativeToTheInputText()
    {
        var result = Sentences.Split("Alpha. Beta.");
        Assert.Equal(2, result.Length);
        Assert.Equal(("Alpha.", 0, 6), (result[0].Text, result[0].StartOffset, result[0].EndOffset));
        Assert.Equal([new SentenceOffset(0, 0)], result[0].Offsets);
        Assert.Equal(("Beta.", 7, 12), (result[1].Text, result[1].StartOffset, result[1].EndOffset));
        Assert.Equal([new SentenceOffset(0, 7)], result[1].Offsets);
    }

    [Fact]
    public void DoesNotSplitInsideNumericLiterals() =>
        Assert.Equal(["The price is $1.50 today."], Texts("The price is $1.50 today."));

    [Fact]
    public void DoesNotSplitOnCommonAbbreviations() =>
        Assert.Equal(["Use e.g. coffee.", "It works."], Texts("Use e.g. coffee. It works."));

    [Fact]
    public void TreatsABlankLineAsASentenceBoundary() =>
        Assert.Equal(["First.", "Second."], Texts("First.\n\nSecond."));

    [Fact]
    public void TreatsABacktickCodeSpanAsASingleToken() =>
        Assert.Equal(["Run `npm test` first.", "Then `git push`."], Texts("Run `npm test` first. Then `git push`."));

    [Fact]
    public void TheFinalSentenceDoesNotRequireATerminator() =>
        Assert.Equal(["Alpha.", "Beta"], Texts("Alpha. Beta"));

    [Fact]
    public void DoesNotSplitOnTerminatorsInsideADoubleQuotedString() =>
        Assert.Equal(["Alpha \"with . and ? inside\" beta.", "Gamma."], Texts("Alpha \"with . and ? inside\" beta. Gamma."));

    [Fact]
    public void ASoftLineBreakIsASpaceNotABoundary() =>
        Assert.Equal(["Anne's second agent joins with the agent link."], Texts("Anne's second agent\njoins with the agent link."));

    [Fact]
    public void TheSpacesAroundASoftLineBreakCollapseWithIt() =>
        Assert.Equal(["A list item that wraps here"], Texts("A list item that\n   wraps here"));

    [Fact]
    public void MapsSentenceOffsetsPastASoftLineBreakBackToTheBlockText()
    {
        const string text = "Alpha beta\n  gamma.";
        var sentence = Assert.Single(Sentences.Split(text));
        Assert.Equal("Alpha beta gamma.", sentence.Text);
        int gamma = sentence.Text.IndexOf("gamma", StringComparison.Ordinal);
        Assert.Equal("gamma", text[Sentences.BlockOffset(sentence, gamma)..Sentences.BlockOffset(sentence, gamma + 5)]);

        // The space a line break became maps to where the line break starts.
        Assert.Equal(text.IndexOf('\n'), Sentences.BlockOffset(sentence, sentence.Text.IndexOf(" gamma", StringComparison.Ordinal)));
        Assert.Equal(text.Length, sentence.EndOffset);
    }

    [Fact]
    public void ALineEndingInTwoSpacesIsAHardBreakAndABoundary() =>
        Assert.Equal(
            ["Given I greet \"world\"", "Then the greeting is \"Hello, world!\""],
            Texts("Given I greet \"world\"  \nThen the greeting is \"Hello, world!\""));

    [Fact]
    public void ALineEndingInABackslashIsAHardBreakTheBackslashIsNotText()
    {
        const string text = "First line\\\nSecond line";
        var result = Sentences.Split(text);
        Assert.Equal(["First line", "Second line"], result.Select(s => s.Text).ToArray());
        Assert.Equal(text.IndexOf("Second", StringComparison.Ordinal), result[1].StartOffset);
    }

    [Fact]
    public void SplitsBetweenTerminatorsOutsideQuotedStringsIgnoringThoseInside() =>
        Assert.Equal(["Alpha \"with ! inside\".", "Beta \"and ? inside\"!"], Texts("Alpha \"with ! inside\". Beta \"and ? inside\"!"));
}
