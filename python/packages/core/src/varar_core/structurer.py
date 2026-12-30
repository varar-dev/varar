"""structurer.py — port of typescript/packages/core/src/structurer.ts.

Groups scanned blocks into Examples, tracking heading scope and orphan attachments.

This is pure syntax — it does NOT decide where one example ends and the next
begins. Instead each candidate records `preceded_by_delimiter` (a heading or
`---` sits before it), and the planner groups adjacent matching candidates into
examples using that flag plus which candidates match a step. See ADR 0012.
"""

from __future__ import annotations

import re
from dataclasses import replace
from typing import Iterable

from varar_core.ast import (
    Block,
    Example,
    Fence,
    Heading,
    Image,
    Table,
    TagComment,
    TagTarget,
    Doc,
)
from varar_core.span import SourceIndex, Span, index, span_at

# A tag name (ADR 0020): lower-case letters, digits and hyphens, not starting
# with a hyphen. The same rule names a group.
_TAG_TOKEN = re.compile(r"@([a-z0-9][a-z0-9-]*)")


def tags_of(comment_text: str) -> tuple[str, ...] | None:
    """The tags of a comment whose WHOLE content is `@name` tokens separated by
    whitespace, or None for any other comment — which is simply ignored."""
    tokens = comment_text.split()
    if not tokens:
        return None
    tags: list[str] = []
    for token in tokens:
        m = _TAG_TOKEN.fullmatch(token)
        if m is None:
            return None
        tags.append(m.group(1))
    return tuple(tags)


def _union(*lists: Iterable[str]) -> tuple[str, ...]:
    return tuple(sorted({t for lst in lists for t in lst}))


def structure(
    path: str, source: str, blocks: tuple[Block, ...], idx: SourceIndex | None = None
) -> Doc:
    """Group *blocks* into Examples, scoped by headings, with orphan attachments.
    *idx* is the source's span index, built here unless the caller already has
    one."""
    if idx is None:
        idx = index(source)
    examples: list[Example] = []
    orphan_attachments: list[Table | Fence | Image] = []
    headings: list[Heading] = []
    # (level, text, tags) — a section's own tags, inherited by its subsections.
    scope_stack: list[tuple[int, str, tuple[str, ...]]] = []
    tag_comments: list[TagComment] = []
    # Tags on the whole oath: a tag comment above its first heading.
    oath_tags: tuple[str, ...] = ()
    # A tag comment waiting for the block after it to say what it tags.
    pending: tuple[tuple[str, ...], Span] | None = None

    def settle(target: TagTarget, example: int | None = None) -> tuple[str, ...]:
        nonlocal pending
        if pending is None:
            return ()
        tags, span = pending
        pending = None
        tag_comments.append(TagComment(tags=tags, span=span, target=target, example=example))
        return tags

    last_example_idx = -1
    attachment_open = False
    # A heading or thematic break seen since the previous candidate — the next
    # candidate is then delimiter-preceded. Starts True so the first candidate in
    # the file counts as delimiter-preceded (nothing to merge into).
    delimiter_pending = True

    for block in blocks:
        kind = block.kind

        # A tag comment followed by a table, a fence or a `---` tags nothing.
        if kind in ("table", "fence", "image", "thematic_break"):
            settle("nothing")

        if kind == "comment":
            # Not prose, not a delimiter: it leaves the open example and any
            # attachment window as they were. Only a tag comment means anything.
            if pending is not None:
                settle("nothing")
            tags = tags_of(block.text)  # type: ignore[union-attr]
            if tags is not None:
                pending = (tags, block.span)  # type: ignore[assignment]

        elif kind == "heading":
            section_tags: tuple[str, ...] = ()
            if pending is not None:
                if not headings:
                    oath_tags = _union(oath_tags, settle("oath"))
                else:
                    section_tags = settle("section")
            headings.append(block)  # type: ignore[arg-type]
            # Pop deeper-or-equal-level entries before pushing the new heading.
            while scope_stack and scope_stack[-1][0] >= block.level:  # type: ignore[union-attr]
                scope_stack.pop()
            scope_stack.append((block.level, block.text, section_tags))  # type: ignore[union-attr]
            attachment_open = False
            delimiter_pending = True

        elif kind in ("paragraph", "list_item", "blockquote"):
            own = settle("example", len(examples))
            examples.append(
                Example(
                    scope_stack=tuple(text for _, text, _ in scope_stack),
                    span=block.span,
                    body=(block,),
                    preceded_by_delimiter=delimiter_pending,
                    tags=_union(oath_tags, *(t for _, _, t in scope_stack), own),
                )
            )
            last_example_idx = len(examples) - 1
            attachment_open = True
            delimiter_pending = False

        elif kind in ("table", "fence", "image"):
            if attachment_open and last_example_idx >= 0:
                prev = examples[last_example_idx]
                new_span = span_at(
                    idx,
                    prev.span.start_offset,  # type: ignore[union-attr]
                    block.span.end_offset,  # type: ignore[union-attr]
                )
                examples[last_example_idx] = replace(
                    prev, span=new_span, body=prev.body + (block,)
                )
            else:
                orphan_attachments.append(block)  # type: ignore[arg-type]

        elif kind == "thematic_break":
            attachment_open = False
            delimiter_pending = True

    settle("nothing")
    # A tag comment above the first heading tags the whole oath, including the
    # candidates already seen above it.
    tagged = (
        examples
        if not oath_tags
        else [replace(ex, tags=_union(ex.tags, oath_tags)) for ex in examples]
    )
    return Doc(
        path=path,
        source=source,
        examples=tuple(tagged),
        orphan_attachments=tuple(orphan_attachments),
        headings=tuple(headings),
        tag_comments=tuple(tag_comments),
    )
