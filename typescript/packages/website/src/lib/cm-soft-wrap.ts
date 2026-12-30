import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'

// Soft line breaks for prose: a long line wraps at the editor's edge instead
// of running out of sight. So that a wrapped line is not taken for a line
// break in the file, every continuation row hangs two characters in and
// carries a small turn arrow in that space.

// The arrow, as a mask so it takes the text colour in either theme.
const ARROW =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M3 3v5h9M9 5l3 3-3 3' fill='none' stroke='black' stroke-width='1.5'/%3E%3C/svg%3E\")"

const INDENT = '2ch'

const softWrapTheme = EditorView.baseTheme({
  '.cm-line': {
    position: 'relative',
    paddingLeft: `calc(6px + ${INDENT})`,
    textIndent: `-${INDENT}`,
  },
  // text-indent is inherited: keep it out of anything laid out inside a line.
  '.cm-line > *': { textIndent: '0' },
  // One arrow per continuation row: the strip starts under the first row
  // and repeats down the rest of the line.
  '.cm-line::before': {
    content: '""',
    position: 'absolute',
    left: '6px',
    top: '1lh',
    bottom: '0',
    width: '1.4ch',
    background: 'currentColor',
    opacity: '0.45',
    maskImage: ARROW,
    maskRepeat: 'repeat-y',
    maskSize: '100% 1lh',
    maskPosition: 'left top',
    pointerEvents: 'none',
  },
})

export function softWrap(): Extension {
  return [EditorView.lineWrapping, softWrapTheme]
}
