"""ADR 0020 §4: HTML comment blocks and tag comments.

Port of typescript/packages/core/tests/tag-comments.test.ts.
"""
from __future__ import annotations

from varar_core.parse import parse
from varar_core.structurer import tags_of


def test_a_comment_whose_whole_content_is_name_tokens_is_a_tag_comment():
    assert tags_of(" @browser  @smoke ") == ("browser", "smoke")
    assert tags_of("@a-1") == ("a-1",)


def test_any_other_comment_is_not():
    assert tags_of("") is None
    assert tags_of("@browser and more") is None
    assert tags_of("@Browser") is None
    assert tags_of("@-x") is None
    assert tags_of("a note") is None


def test_a_comment_is_its_own_block_it_interrupts_a_paragraph_and_leaves_the_key():
    doc = parse("x.md", "# X\n\n<!-- @a -->\nI add 1.\nI add 2.\n")
    assert len(doc.examples) == 1
    assert doc.examples[0].tags == ("a",)
    assert doc.examples[0].body[0].text == "I add 1.\nI add 2."  # type: ignore[union-attr]


def test_a_paragraph_line_opening_a_comment_ends_the_paragraph():
    doc = parse("x.md", "I add 1.\n<!-- @a -->\nI add 2.\n")
    assert [ex.body[0].text for ex in doc.examples] == ["I add 1.", "I add 2."]  # type: ignore[union-attr]
    assert [ex.tags for ex in doc.examples] == [(), ("a",)]
    assert [ex.preceded_by_delimiter for ex in doc.examples] == [True, False]


def test_a_multi_line_comment_ends_on_the_line_holding_the_close():
    doc = parse("x.md", "<!--\n@a\n@b\n-->\nText.\n")
    assert len(doc.tag_comments) == 1
    assert doc.tag_comments[0].tags == ("a", "b")
    assert doc.examples[0].tags == ("a", "b")


def test_text_after_the_close_on_its_line_makes_the_comment_more_than_tags():
    doc = parse("x.md", "<!-- @a --> trailing\n\nText.\n")
    assert doc.tag_comments == ()


def test_a_tag_comment_above_the_first_heading_tags_candidates_above_and_below_it():
    doc = parse("x.md", "Intro.\n\n<!-- @all -->\n## A\n\nOne.\n\n## B\n\nTwo.\n")
    assert doc.tag_comments[0].target == "oath"
    assert [ex.tags for ex in doc.examples] == [("all",), ("all",), ("all",)]


def test_a_section_tag_ends_where_a_heading_of_the_same_level_starts():
    doc = parse("x.md", "# T\n\n<!-- @s -->\n## A\n\n### A1\n\nOne.\n\n## B\n\nTwo.\n")
    assert [ex.tags for ex in doc.examples] == [("s",), ()]


def test_a_tag_comment_before_a_break_or_the_end_tags_nothing():
    doc = parse("x.md", "<!-- @a -->\n---\n\n<!-- @b -->\n")
    assert [(c.tags, c.target, c.example) for c in doc.tag_comments] == [
        (("a",), "nothing", None),
        (("b",), "nothing", None),
    ]
