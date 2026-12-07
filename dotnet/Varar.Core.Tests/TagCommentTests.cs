using System.Linq;
using Varar.Core;
using Xunit;

namespace Varar.Core.Tests;

// ADR 0020 §4: HTML comment blocks and tag comments. Mirrors tag-comments.test.ts.
public class TagCommentTests
{
    [Fact]
    public void ACommentWhoseWholeContentIsNameTokensIsATagComment()
    {
        Assert.Equal(["browser", "smoke"], Structurer.TagsOf(" @browser  @smoke ")!.Value);
        Assert.Equal(["a-1"], Structurer.TagsOf("@a-1")!.Value);
    }

    [Fact]
    public void AnyOtherCommentIsNot()
    {
        Assert.Null(Structurer.TagsOf(string.Empty));
        Assert.Null(Structurer.TagsOf("@browser and more"));
        Assert.Null(Structurer.TagsOf("@Browser"));
        Assert.Null(Structurer.TagsOf("@-x"));
        Assert.Null(Structurer.TagsOf("a note"));
    }

    [Fact]
    public void ACommentIsItsOwnBlockItInterruptsAParagraphAndLeavesTheKey()
    {
        var doc = Parse.Run("x.md", "# X\n\n<!-- @a -->\nI add 1.\nI add 2.\n");
        var example = Assert.Single(doc.Examples);
        Assert.Equal(["a"], example.Tags);
        var body = Assert.IsType<Paragraph>(example.Body[0]);
        Assert.Equal("I add 1.\nI add 2.", body.Text);
    }

    [Fact]
    public void AMultiLineCommentEndsOnTheLineHoldingTheCloser()
    {
        var doc = Parse.Run("x.md", "<!--\n@a\n@b\n-->\nText.\n");
        var comment = Assert.Single(doc.TagComments);
        Assert.Equal(["a", "b"], comment.Tags);
        Assert.Equal(["a", "b"], doc.Examples[0].Tags);
    }

    [Fact]
    public void TextAfterTheCloserOnItsLineMakesTheCommentMoreThanTags()
    {
        var doc = Parse.Run("x.md", "<!-- @a --> trailing\n\nText.\n");
        Assert.Empty(doc.TagComments);
    }

    [Fact]
    public void ATagCommentAboveTheFirstHeadingTagsCandidatesAboveAndBelowIt()
    {
        var doc = Parse.Run("x.md", "Intro.\n\n<!-- @all -->\n## A\n\nOne.\n\n## B\n\nTwo.\n");
        Assert.Equal("oath", doc.TagComments[0].Target);
        Assert.All(doc.Examples, ex => Assert.Equal(["all"], ex.Tags));
        Assert.Equal(3, doc.Examples.Length);
    }

    [Fact]
    public void ASectionTagEndsWhereAHeadingOfTheSameLevelStarts()
    {
        var doc = Parse.Run("x.md", "# T\n\n<!-- @s -->\n## A\n\n### A1\n\nOne.\n\n## B\n\nTwo.\n");
        Assert.Equal(["s"], doc.Examples[0].Tags);
        Assert.Empty(doc.Examples[1].Tags);
    }
}
