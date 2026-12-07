package dev.varar.core;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import dev.varar.core.Ast.Doc;
import java.util.List;
import org.junit.jupiter.api.Test;

/** ADR 0020 §4: HTML comment blocks and tag comments. Port of {@code tag-comments.test.ts}. */
class TagCommentsTest {

    @Test
    void aCommentWhoseWholeContentIsNameTokensIsATagComment() {
        assertEquals(List.of("browser", "smoke"), Structurer.tagsOf(" @browser  @smoke "));
        assertEquals(List.of("a-1"), Structurer.tagsOf("@a-1"));
    }

    @Test
    void anyOtherCommentIsNot() {
        assertNull(Structurer.tagsOf(""));
        assertNull(Structurer.tagsOf("@browser and more"));
        assertNull(Structurer.tagsOf("@Browser"));
        assertNull(Structurer.tagsOf("@-x"));
        assertNull(Structurer.tagsOf("a note"));
    }

    @Test
    void aCommentIsItsOwnBlockItInterruptsAParagraphAndLeavesTheKey() {
        Doc doc = Parse.parse("x.md", "# X\n\n<!-- @a -->\nI add 1.\nI add 2.\n");
        assertEquals(1, doc.examples().size());
        assertEquals(List.of("a"), doc.examples().get(0).tags());
        Ast.Paragraph body = (Ast.Paragraph) doc.examples().get(0).body().get(0);
        assertEquals("I add 1.\nI add 2.", body.text());
    }

    @Test
    void aMultiLineCommentEndsOnTheLineHoldingTheCloser() {
        Doc doc = Parse.parse("x.md", "<!--\n@a\n@b\n-->\nText.\n");
        assertEquals(1, doc.tagComments().size());
        assertEquals(List.of("a", "b"), doc.tagComments().get(0).tags());
        assertEquals(List.of("a", "b"), doc.examples().get(0).tags());
    }

    @Test
    void textAfterTheCloserOnItsLineMakesTheCommentMoreThanTags() {
        Doc doc = Parse.parse("x.md", "<!-- @a --> trailing\n\nText.\n");
        assertEquals(List.of(), doc.tagComments());
    }

    @Test
    void aTagCommentAboveTheFirstHeadingTagsCandidatesAboveAndBelowIt() {
        Doc doc = Parse.parse("x.md", "Intro.\n\n<!-- @all -->\n## A\n\nOne.\n\n## B\n\nTwo.\n");
        assertEquals(Ast.TagTarget.OATH, doc.tagComments().get(0).target());
        assertEquals(
                List.of(List.of("all"), List.of("all"), List.of("all")),
                doc.examples().stream().map(Ast.Example::tags).toList());
    }

    @Test
    void aSectionTagEndsWhereAHeadingOfTheSameLevelStarts() {
        Doc doc = Parse.parse("x.md", "# T\n\n<!-- @s -->\n## A\n\n### A1\n\nOne.\n\n## B\n\nTwo.\n");
        assertEquals(
                List.of(List.of("s"), List.of()),
                doc.examples().stream().map(Ast.Example::tags).toList());
    }
}
