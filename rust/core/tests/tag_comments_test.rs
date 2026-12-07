//! Port of `tag-comments.test.ts` — ADR 0020 §4: HTML comment blocks and tag
//! comments.

use varar_core::ast::{Block, TagTarget};
use varar_core::parse::parse;
use varar_core::structurer::tags_of;

fn strings(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

#[test]
fn a_comment_whose_whole_content_is_name_tokens_is_a_tag_comment() {
    assert_eq!(Some(strings(&["browser", "smoke"])), tags_of(" @browser  @smoke "));
    assert_eq!(Some(strings(&["a-1"])), tags_of("@a-1"));
}

#[test]
fn any_other_comment_is_not() {
    assert_eq!(None, tags_of(""));
    assert_eq!(None, tags_of("@browser and more"));
    assert_eq!(None, tags_of("@Browser"));
    assert_eq!(None, tags_of("@-x"));
    assert_eq!(None, tags_of("a note"));
}

#[test]
fn a_comment_is_its_own_block_it_interrupts_a_paragraph_and_leaves_the_key() {
    let doc = parse("x.md", "# X\n\n<!-- @a -->\nI add 1.\nI add 2.\n");
    assert_eq!(1, doc.examples.len());
    assert_eq!(strings(&["a"]), doc.examples[0].tags);
    let Block::Paragraph(p) = &doc.examples[0].body[0] else {
        panic!("expected a paragraph");
    };
    assert_eq!("I add 1.\nI add 2.", p.text);
}

#[test]
fn a_multi_line_comment_ends_on_the_line_holding_the_close() {
    let doc = parse("x.md", "<!--\n@a\n@b\n-->\nText.\n");
    assert_eq!(1, doc.tag_comments.len());
    assert_eq!(strings(&["a", "b"]), doc.tag_comments[0].tags);
    assert_eq!(strings(&["a", "b"]), doc.examples[0].tags);
}

#[test]
fn text_after_the_close_on_its_line_makes_the_comment_more_than_tags() {
    let doc = parse("x.md", "<!-- @a --> trailing\n\nText.\n");
    assert!(doc.tag_comments.is_empty());
}

#[test]
fn a_tag_comment_above_the_first_heading_tags_candidates_above_and_below_it() {
    let doc = parse("x.md", "Intro.\n\n<!-- @all -->\n## A\n\nOne.\n\n## B\n\nTwo.\n");
    assert_eq!(TagTarget::Oath, doc.tag_comments[0].target);
    let tags: Vec<Vec<String>> = doc.examples.iter().map(|e| e.tags.clone()).collect();
    assert_eq!(vec![strings(&["all"]); 3], tags);
}

#[test]
fn a_section_tag_ends_where_a_heading_of_the_same_level_starts() {
    let doc = parse("x.md", "# T\n\n<!-- @s -->\n## A\n\n### A1\n\nOne.\n\n## B\n\nTwo.\n");
    let tags: Vec<Vec<String>> = doc.examples.iter().map(|e| e.tags.clone()).collect();
    assert_eq!(vec![strings(&["s"]), vec![]], tags);
}
