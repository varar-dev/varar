import type { Block, Doc, Example, Fence, Heading, Image, Table, TagComment } from './ast.ts'

import { type LineIndex, lineIndex, type Span, spanAt } from './span.ts'

// A tag name (ADR 0020): lower-case letters, digits and hyphens, not starting
// with a hyphen. The same rule names a group.
const TAG_TOKEN = /^@([a-z0-9][a-z0-9-]*)$/

// The tags of a comment whose WHOLE content is `@name` tokens separated by
// whitespace, or undefined for any other comment — which is simply ignored.
export function tagsOf(commentText: string): ReadonlyArray<string> | undefined {
  const tokens = commentText.trim().split(/\s+/)
  if (tokens.length === 0 || tokens[0] === '') return undefined
  const tags: string[] = []
  for (const token of tokens) {
    const m = TAG_TOKEN.exec(token)
    if (!m) return undefined
    tags.push(m[1] as string)
  }
  return tags
}

function union(...lists: ReadonlyArray<ReadonlyArray<string>>): ReadonlyArray<string> {
  return [...new Set(lists.flat())].sort()
}

// Every paragraph / list item / blockquote becomes a candidate example. The
// names come later (the planner takes the first sentence). Headings are scope
// markers: they wrap whatever candidate blocks fall under them into nested
// `describe` groups at runtime.
//
// Tables, fences and images (ADR 0023) immediately following a candidate (with no intervening
// heading or thematic break) attach to that candidate's body so the planner can
// hand them to the last matched step. Otherwise they're orphans.
//
// This is pure syntax — it does NOT decide where one example ends and the next
// begins. Instead each candidate records `precededByDelimiter` (a heading or
// `---` sits before it), and the planner groups adjacent matching candidates
// into examples using that flag plus which candidates match a step. See ADR
// 0012.
export function structure(
  path: string,
  source: string,
  blocks: ReadonlyArray<Block>,
  lineStarts: LineIndex = lineIndex(source),
): Doc {
  const examples: Example[] = []
  const orphanAttachments: (Table | Fence | Image)[] = []
  const headings: Heading[] = []
  const scopeStack: { level: number; text: string; tags: ReadonlyArray<string> }[] = []
  const tagComments: TagComment[] = []
  // Tags on the whole oath: a tag comment above its first heading.
  let oathTags: ReadonlyArray<string> = []
  // A tag comment waiting for the block after it to say what it tags.
  let pending: { tags: ReadonlyArray<string>; span: Span } | undefined
  const settle = (target: TagComment['target'], example?: number): ReadonlyArray<string> => {
    if (!pending) return []
    const { tags, span } = pending
    pending = undefined
    tagComments.push({ tags, span, target, ...(example !== undefined ? { example } : {}) })
    return tags
  }
  let lastExampleIdx = -1
  let attachmentOpen = false
  // A heading or thematic break seen since the previous candidate — the next
  // candidate is then delimiter-preceded. Starts true so the first candidate in
  // the file counts as delimiter-preceded (nothing to merge into).
  let delimiterPending = true

  for (const block of blocks) {
    // A tag comment followed by a table, a fence or a `---` tags nothing.
    if (
      block.kind === 'table' ||
      block.kind === 'fence' ||
      block.kind === 'image' ||
      block.kind === 'thematic_break'
    ) {
      settle('nothing')
    }
    switch (block.kind) {
      case 'comment': {
        // Not prose, not a delimiter: it leaves the open example and any
        // attachment window as they were. Only a tag comment means anything.
        if (pending) settle('nothing')
        const tags = tagsOf(block.text)
        if (tags) pending = { tags, span: block.span }
        break
      }
      case 'heading': {
        let sectionTags: ReadonlyArray<string> = []
        if (pending) {
          if (headings.length === 0) oathTags = union(oathTags, settle('oath'))
          else sectionTags = settle('section')
        }
        headings.push(block)
        // Pop deeper-or-equal-level entries before pushing the new heading.
        while (
          scopeStack.length > 0 &&
          (scopeStack[scopeStack.length - 1]?.level ?? 0) >= block.level
        ) {
          scopeStack.pop()
        }
        scopeStack.push({ level: block.level, text: block.text, tags: sectionTags })
        attachmentOpen = false
        delimiterPending = true
        break
      }
      case 'paragraph':
      case 'list_item':
      case 'blockquote': {
        const own = settle('example', examples.length)
        examples.push({
          scopeStack: scopeStack.map((s) => s.text),
          span: block.span,
          body: [block],
          precededByDelimiter: delimiterPending,
          tags: union(oathTags, ...scopeStack.map((s) => s.tags), own),
        })
        lastExampleIdx = examples.length - 1
        attachmentOpen = true
        delimiterPending = false
        break
      }
      case 'table':
      case 'fence':
      case 'image': {
        if (attachmentOpen && lastExampleIdx >= 0) {
          const prev = examples[lastExampleIdx]
          if (prev) {
            const span = spanAt(lineStarts, prev.span.startOffset, block.span.endOffset)
            examples[lastExampleIdx] = { ...prev, span, body: [...prev.body, block] }
            break
          }
        }
        orphanAttachments.push(block)
        break
      }
      case 'thematic_break': {
        attachmentOpen = false
        delimiterPending = true
        break
      }
    }
  }

  settle('nothing')
  // A tag comment above the first heading tags the whole oath, including the
  // candidates already seen above it.
  const tagged =
    oathTags.length === 0
      ? examples
      : examples.map((ex) => ({ ...ex, tags: union(ex.tags, oathTags) }))
  return { path, source, examples: tagged, orphanAttachments, headings, tagComments }
}
