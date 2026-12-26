// One sentence of a block's text, as the matcher sees it.
//
// A soft line break (a plain newline inside a paragraph, which Markdown renders
// as a space) is not a boundary: the line break and the spaces around it read
// as one space in `text`, so a step expression can span a wrapped line. Only a
// hard line break ends a sentence (see splitSentences). Because collapsing a
// line break changes the text's length, `offsets` maps a position in `text`
// back to the block text: use `blockOffset`.
export type Sentence = {
  readonly text: string
  // Where the sentence starts and ends in the block text.
  readonly startOffset: number
  readonly endOffset: number
  // Where each stretch of `text` starts in the block text, in order. The first
  // entry is always `{ textOffset: 0, blockOffset: startOffset }`; every soft
  // line break adds one after the space it became.
  readonly offsets: ReadonlyArray<SentenceOffset>
}

export type SentenceOffset = {
  readonly textOffset: number
  readonly blockOffset: number
}

const ABBREVIATIONS = new Set(['e.g.', 'i.e.', 'etc.', 'cf.', 'vs.'])

// A soft line break and the spaces or tabs around it: one space in a sentence.
const SOFT_BREAK = /[ \t]*\n[ \t]*/g

// Splits a block's text into sentences on `.`, `!` and `?` (with the guards
// below) and on hard line breaks: a line ending in a backslash or in two or
// more spaces (CommonMark's hard line break), or followed by a blank line.
// Any other newline is a soft line break and stays inside the sentence.
export function splitSentences(text: string): ReadonlyArray<Sentence> {
  const out: Sentence[] = []
  let i = 0
  let segmentStart = 0
  const skip = new Array(text.length).fill(false)

  // Mark backtick code spans and double-quoted strings as no-split zones.
  // This keeps terminators like `!` and `?` inside `"Hello, world!"` from
  // breaking up a sentence the matcher needs as a whole `{string}` token.
  for (let j = 0; j < text.length; j++) {
    const c = text.charCodeAt(j)
    if (c === 0x60 /* ` */) {
      const close = text.indexOf('`', j + 1)
      if (close === -1) break
      for (let k = j; k <= close; k++) skip[k] = true
      j = close
    } else if (c === 0x22 /* " */) {
      const close = text.indexOf('"', j + 1)
      if (close === -1) break
      for (let k = j; k <= close; k++) skip[k] = true
      j = close
    }
  }

  while (i < text.length) {
    if (skip[i]) {
      i++
      continue
    }
    const ch = text.charCodeAt(i)
    const terminator = ch === 0x2e /* . */ || ch === 0x21 /* ! */ || ch === 0x3f /* ? */
    if ((terminator && !(ch === 0x2e && isInsideNumberOrAbbrev(text, i))) || isHardBreak(text, i)) {
      // A terminator belongs to its sentence; a hard break's backslash is markup.
      const end = terminator ? i + 1 : text.charCodeAt(i - 1) === 0x5c /* \ */ ? i - 1 : i
      pushSegment(out, text, segmentStart, end)
      i = terminator ? i + 1 : i
      // Skip any following whitespace (spaces + newlines) so the next sentence
      // starts at its first content character.
      while (i < text.length && isSpace(text.charCodeAt(i))) i++
      segmentStart = i
      continue
    }
    i++
  }
  pushSegment(out, text, segmentStart, text.length)
  return out
}

// Where `textOffset` (a position in `sentence.text`) is in the block text.
export function blockOffset(sentence: Sentence, textOffset: number): number {
  let at = sentence.offsets[0] ?? { textOffset: 0, blockOffset: sentence.startOffset }
  for (const o of sentence.offsets) {
    if (o.textOffset > textOffset) break
    at = o
  }
  return at.blockOffset + (textOffset - at.textOffset)
}

// A newline that ends a sentence: after a backslash, after two or more spaces,
// or before a blank line (or the end of the text).
function isHardBreak(text: string, i: number): boolean {
  if (text.charCodeAt(i) !== 0x0a) return false
  if (text.charCodeAt(i - 1) === 0x5c /* \ */) return true
  if (text.charCodeAt(i - 1) === 0x20 && text.charCodeAt(i - 2) === 0x20) return true
  let j = i + 1
  while (j < text.length && (text.charCodeAt(j) === 0x20 || text.charCodeAt(j) === 0x09)) j++
  return j >= text.length || text.charCodeAt(j) === 0x0a
}

function isSpace(c: number): boolean {
  return c === 0x20 || c === 0x09 || c === 0x0a
}

function pushSegment(out: Sentence[], text: string, start: number, end: number): void {
  if (end <= start) return
  const raw = text.slice(start, end)
  const trimmed = raw.trim()
  if (trimmed.length === 0) return
  const startOffset = start + (raw.length - raw.trimStart().length)
  const offsets: SentenceOffset[] = [{ textOffset: 0, blockOffset: startOffset }]
  let sentence = ''
  let last = 0
  for (const m of trimmed.matchAll(SOFT_BREAK)) {
    sentence += `${trimmed.slice(last, m.index)} `
    last = m.index + m[0].length
    offsets.push({ textOffset: sentence.length, blockOffset: startOffset + last })
  }
  sentence += trimmed.slice(last)
  out.push({
    text: sentence,
    startOffset,
    endOffset: startOffset + trimmed.length,
    offsets,
  })
}

// The text of a block-text range as a sentence reads it: soft line breaks, and
// the spaces around them, as one space.
export function collapseSoftBreaks(text: string): string {
  return text.replace(SOFT_BREAK, ' ')
}

function isInsideNumberOrAbbrev(text: string, dotPos: number): boolean {
  const prev = text.charCodeAt(dotPos - 1)
  const next = text.charCodeAt(dotPos + 1)
  if (prev >= 0x30 && prev <= 0x39 && next >= 0x30 && next <= 0x39) return true
  // Check known abbreviations ending at dotPos+1
  for (const abbrev of ABBREVIATIONS) {
    if (text.slice(Math.max(0, dotPos + 1 - abbrev.length), dotPos + 1) === abbrev) return true
  }
  // Lowercase letter following → likely intra-word
  if (next >= 0x61 && next <= 0x7a) return true
  return false
}
