import { type ExtensionContext, Range, type TextEditor, ThemeColor, window } from 'vscode'
import type { LanguageClient } from 'vscode-languageclient/node'

// -----------------------------------------------------------------------------
// Stimulus and sensor values, told apart at a glance.
//
// The server marks every semantic token with the role of its step, but a
// semantic token can only change a glyph's colour and font style — VS Code has
// no rule that draws a box. Decorations can, so this reads the same tokens the
// editor highlights with and outlines each captured value: dashed for a
// stimulus (a value the example feeds the software), solid for a sensor (one
// the software's answer is compared against). Line style rather than colour,
// so it reads the same in every theme and to a colour-blind eye.
// -----------------------------------------------------------------------------

type Legend = {
  readonly tokenTypes: ReadonlyArray<string>
  readonly tokenModifiers: ReadonlyArray<string>
}

type TokenRange = {
  readonly line: number
  readonly start: number
  readonly end: number
}

export type RoleRanges = {
  readonly stimulus: ReadonlyArray<TokenRange>
  readonly sensor: ReadonlyArray<TokenRange>
}

// Pure: the `parameter` tokens of an LSP relative-encoded token array, split by
// the role modifier they carry. Positions are 0-based, as LSP and VS Code have
// them. A legend without a role (an older server) yields nothing for it.
export function decodeRoleRanges(data: ReadonlyArray<number>, legend: Legend): RoleRanges {
  const parameter = legend.tokenTypes.indexOf('parameter')
  const bit = (name: string): number => {
    const index = legend.tokenModifiers.indexOf(name)
    return index === -1 ? 0 : 1 << index
  }
  const stimulusBit = bit('stimulus')
  const sensorBit = bit('sensor')
  const stimulus: TokenRange[] = []
  const sensor: TokenRange[] = []
  let line = 0
  let char = 0
  for (let i = 0; i + 4 < data.length; i += 5) {
    const deltaLine = data[i] as number
    const deltaChar = data[i + 1] as number
    line += deltaLine
    char = deltaLine === 0 ? char + deltaChar : deltaChar
    if (data[i + 3] !== parameter) continue
    const range = { line, start: char, end: char + (data[i + 2] as number) }
    const modifiers = data[i + 4] as number
    if (modifiers & sensorBit) sensor.push(range)
    else if (modifiers & stimulusBit) stimulus.push(range)
  }
  return { stimulus, sensor }
}

export function registerRoleDecorations(
  context: ExtensionContext,
  lspClient: LanguageClient,
  started: Promise<void>,
): void {
  const box = (style: 'dashed' | 'solid') =>
    window.createTextEditorDecorationType({
      border: `1px ${style}`,
      borderColor: new ThemeColor('varar.stepValueBorder'),
      borderRadius: '3px',
    })
  const stimulusBox = box('dashed')
  const sensorBox = box('solid')

  const toRanges = (ranges: ReadonlyArray<TokenRange>): Range[] =>
    ranges.map((r) => new Range(r.line, r.start, r.line, r.end))

  const paint = async (editor: TextEditor): Promise<void> => {
    const document = editor.document
    if (document.uri.scheme !== 'file' || !document.fileName.endsWith('.md')) return
    const legend = lspClient.initializeResult?.capabilities.semanticTokensProvider?.legend
    if (!legend) return
    const version = document.version
    let data: ReadonlyArray<number>
    try {
      const result = await lspClient.sendRequest<{ data: number[] } | null>(
        'textDocument/semanticTokens/full',
        { textDocument: { uri: document.uri.toString() } },
      )
      data = result?.data ?? []
    } catch {
      // The server is stopping, or the request was cancelled: leave the
      // decorations as they are; the next reindex paints again.
      return
    }
    // The author typed while the request was out. These ranges describe text
    // that is gone; the reindex that edit causes brings the right ones.
    if (document.version !== version) return
    const roles = decodeRoleRanges(data, legend)
    editor.setDecorations(stimulusBox, toRanges(roles.stimulus))
    editor.setDecorations(sensorBox, toRanges(roles.sensor))
  }

  const paintAll = (): void => {
    for (const editor of window.visibleTextEditors) void paint(editor)
  }

  context.subscriptions.push(
    stimulusBox,
    sensorBox,
    // Every reindex — an edit to an oath or to a step file, either of which
    // can change what matches and in which role — ends with this notification.
    lspClient.onNotification('var/didIndex', paintAll),
    window.onDidChangeVisibleTextEditors(paintAll),
  )
  void started.then(paintAll)
}
