import type { Block, SegmentOffset } from './ast.ts'
import { type LineIndex, lineIndex, type Span, spanAt } from './span.ts'
import { columnCount, parseRowCells } from './table-cells.ts'

// A scanned source line with the offsets needed to materialize spans on the
// blocks built from it.
type RawLine = {
  readonly text: string
  readonly startOffset: number
  readonly endOffset: number
}

export function scan(
  source: string,
  lineStarts: LineIndex = lineIndex(source),
): ReadonlyArray<Block> {
  const blocks: Block[] = []
  const lines = splitLines(source)

  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line) {
      i++
      continue
    }
    if (line.text.trim().length === 0) {
      i++
      continue
    }
    const fence = tryFence(source, lineStarts, lines, i)
    if (fence) {
      blocks.push(fence.fence)
      i = fence.next
      continue
    }
    const comment = tryComment(source, lineStarts, lines, i)
    if (comment) {
      blocks.push(comment.comment)
      i = comment.next
      continue
    }
    const tableResult = tryTable(lineStarts, lines, i)
    if (tableResult) {
      blocks.push(tableResult.table)
      i = tableResult.next
      continue
    }
    const thematic = tryThematic(lineStarts, line)
    if (thematic) {
      blocks.push(thematic)
      i++
      continue
    }
    const bqResult = tryBlockquote(lineStarts, lines, i)
    if (bqResult) {
      blocks.push(bqResult.quote)
      i = bqResult.next
      continue
    }
    const heading = tryHeading(lineStarts, line)
    if (heading) {
      blocks.push(heading)
      i++
      continue
    }
    const listItem = tryListItem(lineStarts, line)
    if (listItem) {
      blocks.push(listItem)
      i++
      continue
    }
    const { paragraph, next } = consumeParagraph(source, lineStarts, lines, i)
    blocks.push(imageOf(lineStarts, paragraph) ?? paragraph)
    i = next
  }
  return blocks
}

function splitLines(source: string): ReadonlyArray<RawLine> {
  const out: RawLine[] = []
  let start = 0
  for (let i = 0; i < source.length; i++) {
    if (source.charCodeAt(i) === 0x0a) {
      out.push({ text: source.slice(start, i), startOffset: start, endOffset: i })
      start = i + 1
    }
  }
  if (start <= source.length) {
    out.push({ text: source.slice(start), startOffset: start, endOffset: source.length })
  }
  return out
}

const THEMATIC_RE = /^\s*([-*_])(\s*\1){2,}\s*$/
const UL_RE = /^(\s*)([-*+])\s+(.*)$/
const OL_RE = /^(\s*)(\d+)([.)])\s+(.*)$/
const BQ_RE = /^>\s?(.*)$/
const HEADING_PREFIX_RE = /^#{1,6}\s+/

function tryThematic(lineStarts: LineIndex, line: RawLine): Block | undefined {
  if (!THEMATIC_RE.test(line.text)) return undefined
  return {
    kind: 'thematic_break',
    span: spanAt(lineStarts, line.startOffset, line.endOffset),
  }
}

function tryHeading(lineStarts: LineIndex, line: RawLine): Block | undefined {
  const m = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line.text)
  if (!m) return undefined
  const hashes = m[1] ?? ''
  const text = (m[2] ?? '').trim()
  const level = hashes.length as 1 | 2 | 3 | 4 | 5 | 6
  const span = spanAt(lineStarts, line.startOffset, line.endOffset)
  return { kind: 'heading', level, text, span }
}

function tryListItem(lineStarts: LineIndex, line: RawLine): Block | undefined {
  const ul = UL_RE.exec(line.text)
  if (ul) {
    const text = ul[3] ?? ''
    const markerStart = line.startOffset + (ul[1] ?? '').length
    const markerEnd = markerStart + (ul[2] ?? '').length
    const textStart = line.startOffset + line.text.indexOf(text)
    return {
      kind: 'list_item',
      ordered: false,
      text,
      span: spanAt(lineStarts, line.startOffset, line.endOffset),
      segmentMap: [{ textOffset: 0, sourceOffset: textStart }],
      markerSpan: spanAt(lineStarts, markerStart, markerEnd),
    }
  }
  const ol = OL_RE.exec(line.text)
  if (ol) {
    const text = ol[4] ?? ''
    const markerStart = line.startOffset + (ol[1] ?? '').length
    const markerEnd = markerStart + (ol[2] ?? '').length + (ol[3] ?? '').length
    const textStart = line.startOffset + line.text.indexOf(text)
    return {
      kind: 'list_item',
      ordered: true,
      text,
      span: spanAt(lineStarts, line.startOffset, line.endOffset),
      segmentMap: [{ textOffset: 0, sourceOffset: textStart }],
      markerSpan: spanAt(lineStarts, markerStart, markerEnd),
    }
  }
  return undefined
}

function tryBlockquote(
  lineStarts: LineIndex,
  lines: ReadonlyArray<RawLine>,
  startIdx: number,
): { quote: Block; next: number } | undefined {
  const first = lines[startIdx]
  if (!first) return undefined
  const m = BQ_RE.exec(first.text)
  if (!m) return undefined

  // Each quoted line drops its `> ` prefix — block structure, not text — so
  // the joined text needs one segment entry per line to map back to source.
  const firstSegment = m[1] ?? ''
  const segments: string[] = [firstSegment]
  const segmentMap: SegmentOffset[] = [
    { textOffset: 0, sourceOffset: first.startOffset + first.text.indexOf(firstSegment) },
  ]
  let joinedTextOffset = firstSegment.length

  let i = startIdx + 1
  let endOffset = first.endOffset
  while (i < lines.length) {
    const ln = lines[i]
    if (!ln) break
    const next = BQ_RE.exec(ln.text)
    if (!next) break
    const segment = next[1] ?? ''
    joinedTextOffset += 1 // newline separator
    segmentMap.push({
      textOffset: joinedTextOffset,
      sourceOffset: ln.startOffset + ln.text.indexOf(segment),
    })
    segments.push(segment)
    joinedTextOffset += segment.length
    endOffset = ln.endOffset
    i++
  }
  return {
    quote: {
      kind: 'blockquote',
      text: segments.join('\n'),
      span: spanAt(lineStarts, first.startOffset, endOffset),
      segmentMap,
    },
    next: i,
  }
}

function consumeParagraph(
  source: string,
  lineStarts: LineIndex,
  lines: ReadonlyArray<RawLine>,
  startIdx: number,
): { paragraph: Block; next: number } {
  const first = lines[startIdx]
  if (!first) throw new Error('invariant: startIdx out of range')
  let endIdx = startIdx
  while (endIdx + 1 < lines.length) {
    const candidateIdx = endIdx + 1
    const candidate = lines[candidateIdx]
    if (!candidate) break
    if (candidate.text.trim().length === 0) break
    if (startsAnotherBlock(candidate.text)) break
    if (ROW_RE.test(candidate.text)) break
    if (startsTable(candidate, lines[candidateIdx + 1])) break
    endIdx++
  }
  const last = lines[endIdx]
  if (!last) throw new Error('invariant: endIdx out of range')
  const startOffset = first.startOffset
  const endOffset = last.endOffset
  return {
    paragraph: {
      kind: 'paragraph',
      text: source.slice(startOffset, endOffset),
      span: spanAt(lineStarts, startOffset, endOffset),
      segmentMap: [{ textOffset: 0, sourceOffset: startOffset }],
    },
    next: endIdx + 1,
  }
}

// True when `text` opens a block that ends a paragraph or a table without a blank line.
function startsAnotherBlock(text: string): boolean {
  return (
    HEADING_PREFIX_RE.test(text) ||
    UL_RE.test(text) ||
    OL_RE.test(text) ||
    BQ_RE.test(text) ||
    FENCE_RE.test(text) ||
    THEMATIC_RE.test(text) ||
    COMMENT_RE.test(text)
  )
}

// ADR 0023: a paragraph that is nothing but one image. The destination has no
// whitespace or parentheses (or sits in `<…>`); the optional title is in double
// or single quotes. A paragraph with anything else in it stays a paragraph.
const IMAGE_RE = /^!\[([^\]]*)\]\(\s*(<[^<>]*>|[^\s()<>]+)(?:\s+(?:"([^"]*)"|'([^']*)'))?\s*\)$/

function imageOf(lineStarts: LineIndex, paragraph: Block): Block | undefined {
  if (paragraph.kind !== 'paragraph') return undefined
  const text = paragraph.text.trim()
  const m = IMAGE_RE.exec(text)
  if (!m) return undefined
  const written = m[2] ?? ''
  const target = written.startsWith('<') ? written.slice(1, -1) : written
  // `![` + alt + `](` come before the destination, so a search from there
  // cannot land on the same text inside the alt.
  const alt = m[1] ?? ''
  const start =
    paragraph.span.startOffset +
    paragraph.text.indexOf(text) +
    text.indexOf(written, alt.length + 4)
  const targetStart = written.startsWith('<') ? start + 1 : start
  const title = m[3] ?? m[4]
  return {
    kind: 'image',
    span: paragraph.span,
    alt,
    target,
    targetSpan: spanAt(lineStarts, targetStart, targetStart + target.length),
    ...(title !== undefined ? { title } : {}),
  }
}

const FENCE_RE = /^(`{3,})\s*(\S*)\s*$/

// ADR 0020: an HTML comment block, as CommonMark has it — it opens on a line
// starting with `<!--` (up to three spaces in), may interrupt a paragraph, and
// ends on the line holding `-->` (the end of the source when none does).
const COMMENT_RE = /^ {0,3}<!--/

function tryComment(
  source: string,
  lineStarts: LineIndex,
  lines: ReadonlyArray<RawLine>,
  startIdx: number,
): { comment: Block; next: number } | undefined {
  const start = lines[startIdx]
  if (!start || !COMMENT_RE.test(start.text)) return undefined
  const open = start.startOffset + start.text.indexOf('<!--') + 4
  let i = startIdx
  let close = -1
  while (i < lines.length) {
    const ln = lines[i] as RawLine
    const from = i === startIdx ? open - ln.startOffset : 0
    const at = ln.text.indexOf('-->', from)
    if (at >= 0) {
      close = ln.startOffset + at
      break
    }
    i++
  }
  const last = lines[Math.min(i, lines.length - 1)] as RawLine
  // Anything after `-->` on its line still belongs to the block; it makes the
  // content more than tags, so the text keeps it.
  const text =
    close >= 0
      ? source.slice(open, close) + source.slice(close + 3, last.endOffset)
      : source.slice(open, last.endOffset)
  return {
    comment: {
      kind: 'comment',
      text,
      span: spanAt(lineStarts, start.startOffset, last.endOffset),
    },
    next: i + 1,
  }
}

function tryFence(
  source: string,
  lineStarts: LineIndex,
  lines: ReadonlyArray<RawLine>,
  startIdx: number,
): { fence: Block; next: number } | undefined {
  const start = lines[startIdx]
  if (!start) return undefined
  const open = FENCE_RE.exec(start.text)
  if (!open) return undefined
  const fenceMarker = open[1] ?? ''
  const info = (open[2] ?? '').trim()
  let i = startIdx + 1
  let bodyStart: number | undefined
  let bodyEnd: number | undefined
  let endOffset = start.endOffset
  while (i < lines.length) {
    const ln = lines[i]
    if (!ln) {
      i++
      continue
    }
    const close = FENCE_RE.exec(ln.text)
    if (close && (close[1] ?? '').length >= fenceMarker.length) {
      endOffset = ln.endOffset
      break
    }
    if (bodyStart === undefined) bodyStart = ln.startOffset
    bodyEnd = ln.endOffset + 1 /* include the newline that separates from next line */
    i++
  }
  const body =
    bodyStart !== undefined && bodyEnd !== undefined ? source.slice(bodyStart, bodyEnd) : ''
  const bodySpan = spanAt(lineStarts, bodyStart ?? start.endOffset, bodyEnd ?? start.endOffset)
  return {
    fence: {
      kind: 'fence',
      info,
      body,
      bodySpan,
      span: spanAt(lineStarts, start.startOffset, endOffset),
    },
    next: i + 1,
  }
}

const ROW_RE = /^\|(.+)\|\s*$/
const DELIM_RE = /^ {0,3}\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
const HEADER_ROW_RE = /^ {0,3}\S/

// True when `header` is a table header: a delimiter row follows it. GFM makes
// the outer pipes of both optional. Without them the delimiter row still needs
// a pipe and as many columns as the header, so that text above a `---` is not
// taken for a table.
function startsTable(header: RawLine | undefined, delimiter: RawLine | undefined): boolean {
  if (!header || !delimiter) return false
  if (!DELIM_RE.test(delimiter.text) || !delimiter.text.includes('|')) return false
  if (!HEADER_ROW_RE.test(header.text)) return false
  if (startsAnotherBlock(header.text) || startsAnotherBlock(delimiter.text)) return false
  if (ROW_RE.test(header.text) && ROW_RE.test(delimiter.text)) return true
  return columnCount(header.text) === columnCount(delimiter.text)
}

// A table's body runs to a blank line or the start of another block, per GFM:
// any other line is a row, whatever pipes it has (#250).
function tryTable(
  lineStarts: LineIndex,
  lines: ReadonlyArray<RawLine>,
  startIdx: number,
): { table: Block; next: number } | undefined {
  const headerLine = lines[startIdx]
  const delimLine = lines[startIdx + 1]
  if (!headerLine || !delimLine || !startsTable(headerLine, delimLine)) return undefined
  const headerParsed = parseRowCells(headerLine.text, headerLine.startOffset, lineStarts)
  const header = {
    cells: headerParsed.cells,
    cellSpans: headerParsed.cellSpans,
    span: spanAt(lineStarts, headerLine.startOffset, headerLine.endOffset),
  }
  const rows: {
    cells: ReadonlyArray<string>
    cellSpans: ReadonlyArray<Span>
    span: Span
  }[] = []
  let i = startIdx + 2
  while (i < lines.length) {
    const ln = lines[i]
    if (!ln) break
    if (ln.text.trim().length === 0 || startsAnotherBlock(ln.text)) break
    const parsed = parseRowCells(ln.text, ln.startOffset, lineStarts)
    rows.push({
      cells: parsed.cells,
      cellSpans: parsed.cellSpans,
      span: spanAt(lineStarts, ln.startOffset, ln.endOffset),
    })
    i++
  }
  const lastRow = rows[rows.length - 1]
  const endOffset = lastRow ? lastRow.span.endOffset : delimLine.endOffset
  return {
    table: {
      kind: 'table',
      span: spanAt(lineStarts, headerLine.startOffset, endOffset),
      header,
      rows,
    },
    next: i,
  }
}
