//! Groups the flat scanner output into [`Example`]s, tracking a heading scope
//! stack — port of `structurer.ts` / `Structurer.java`.

use crate::ast::{Block, Doc, Example, Heading, TableOrFence, TagComment, TagTarget};
use crate::span::{SourceIndex, Span};
use regex::Regex;
use std::collections::BTreeSet;
use std::sync::LazyLock;

// A tag name (ADR 0020): lower-case letters, digits and hyphens, not starting
// with a hyphen. The same rule names a group.
static TAG_TOKEN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^@([a-z0-9][a-z0-9-]*)$").unwrap());

/// The tags of a comment whose WHOLE content is `@name` tokens separated by
/// whitespace, or `None` for any other comment — which is simply ignored.
pub fn tags_of(comment_text: &str) -> Option<Vec<String>> {
    let mut tags = Vec::new();
    for token in comment_text.split_whitespace() {
        let m = TAG_TOKEN.captures(token)?;
        tags.push(m.get(1).unwrap().as_str().to_string());
    }
    if tags.is_empty() { None } else { Some(tags) }
}

/// The sorted, de-duplicated union of `lists`.
fn union<'a>(lists: impl IntoIterator<Item = &'a [String]>) -> Vec<String> {
    lists
        .into_iter()
        .flatten()
        .cloned()
        .collect::<BTreeSet<String>>()
        .into_iter()
        .collect()
}

/// Settles the tag comment waiting for its next block (if any) on `target`,
/// recording it, and returns its tags (empty when none was waiting).
fn settle(
    pending: &mut Option<(Vec<String>, Span)>,
    tag_comments: &mut Vec<TagComment>,
    target: TagTarget,
) -> Vec<String> {
    let Some((tags, span)) = pending.take() else {
        return Vec::new();
    };
    tag_comments.push(TagComment {
        tags: tags.clone(),
        span,
        target,
    });
    tags
}

/// Groups `blocks` (scanned from `source`) into a [`Doc`].
///
/// This is pure syntax — it does NOT decide where one example ends and the next
/// begins. Instead each candidate records `preceded_by_delimiter` (a heading or
/// `---` sits before it), and the planner groups adjacent matching candidates
/// into examples using that flag, which candidates match a step, and what the
/// candidate before left open. See ADR 0012 and ADR 0022.
pub fn structure(path: &str, source: &str, blocks: Vec<Block>) -> Doc {
    structure_indexed(path, source, blocks, &SourceIndex::new(source))
}

/// One heading on the scope stack: its level, text and its own section tags.
struct Scope {
    level: usize,
    text: String,
    tags: Vec<String>,
}

/// [`structure`] with the [`SourceIndex`] of `source` already built.
pub fn structure_indexed(path: &str, source: &str, blocks: Vec<Block>, index: &SourceIndex) -> Doc {
    let mut examples: Vec<Example> = Vec::new();
    let mut orphan_attachments: Vec<TableOrFence> = Vec::new();
    let mut headings: Vec<Heading> = Vec::new();
    let mut scope_stack: Vec<Scope> = Vec::new();
    let mut tag_comments: Vec<TagComment> = Vec::new();
    // Tags on the whole oath: a tag comment above its first heading.
    let mut oath_tags: Vec<String> = Vec::new();
    // A tag comment waiting for the block after it to say what it tags.
    let mut pending: Option<(Vec<String>, Span)> = None;
    let mut last_example_idx: Option<usize> = None;
    let mut attachment_open = false;
    // A heading or thematic break seen since the previous candidate — the next
    // candidate is then delimiter-preceded. Starts true so the first candidate in
    // the file counts as delimiter-preceded (nothing to merge into).
    let mut delimiter_pending = true;

    for block in blocks {
        match &block {
            Block::Comment(comment) => {
                // Not prose, not a delimiter: it leaves the open example and any
                // attachment window as they were. Only a tag comment means anything.
                settle(&mut pending, &mut tag_comments, TagTarget::Nothing);
                if let Some(tags) = tags_of(&comment.text) {
                    pending = Some((tags, comment.span));
                }
            }
            Block::Heading(heading) => {
                let mut section_tags = Vec::new();
                if pending.is_some() {
                    if headings.is_empty() {
                        let tags = settle(&mut pending, &mut tag_comments, TagTarget::Oath);
                        oath_tags = union([oath_tags.as_slice(), tags.as_slice()]);
                    } else {
                        section_tags = settle(&mut pending, &mut tag_comments, TagTarget::Section);
                    }
                }
                // Pop deeper-or-equal-level entries before pushing the new heading.
                while scope_stack.last().is_some_and(|e| e.level >= heading.level) {
                    scope_stack.pop();
                }
                scope_stack.push(Scope {
                    level: heading.level,
                    text: heading.text.clone(),
                    tags: section_tags,
                });
                headings.push(heading.clone());
                attachment_open = false;
                delimiter_pending = true;
            }
            Block::Paragraph(_) | Block::ListItem(_) | Block::Blockquote(_) => {
                let own =
                    settle(&mut pending, &mut tag_comments, TagTarget::Example(examples.len()));
                let tags = union(
                    std::iter::once(oath_tags.as_slice())
                        .chain(scope_stack.iter().map(|s| s.tags.as_slice()))
                        .chain(std::iter::once(own.as_slice())),
                );
                let block_span = block.span();
                examples.push(Example {
                    scope_stack: scope_stack.iter().map(|s| s.text.clone()).collect(),
                    span: block_span,
                    body: vec![block],
                    preceded_by_delimiter: delimiter_pending,
                    tags,
                });
                last_example_idx = Some(examples.len() - 1);
                attachment_open = true;
                delimiter_pending = false;
            }
            Block::Table(_) | Block::Fence(_) | Block::Image(_) => {
                // A tag comment followed by a table, a fence or an image tags
                // nothing.
                settle(&mut pending, &mut tag_comments, TagTarget::Nothing);
                let target = if attachment_open {
                    last_example_idx
                } else {
                    None
                };
                if let Some(idx) = target {
                    let block_span = block.span();
                    examples[idx].span =
                        index.span(examples[idx].span.start_offset, block_span.end_offset);
                    examples[idx].body.push(block);
                } else {
                    orphan_attachments.push(match block {
                        Block::Table(t) => TableOrFence::Table(t),
                        Block::Fence(f) => TableOrFence::Fence(f),
                        Block::Image(i) => TableOrFence::Image(i),
                        _ => unreachable!(),
                    });
                }
            }
            Block::ThematicBreak(_) => {
                // A tag comment followed by a `---` tags nothing.
                settle(&mut pending, &mut tag_comments, TagTarget::Nothing);
                attachment_open = false;
                delimiter_pending = true;
            }
        }
    }

    settle(&mut pending, &mut tag_comments, TagTarget::Nothing);
    // A tag comment above the first heading tags the whole oath, including the
    // candidates already seen above it.
    if !oath_tags.is_empty() {
        for ex in &mut examples {
            ex.tags = union([ex.tags.as_slice(), oath_tags.as_slice()]);
        }
    }

    Doc {
        path: path.to_string(),
        source: source.to_string(),
        examples,
        orphan_attachments,
        headings,
        tag_comments,
    }
}
