import { existsSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type {
  ExampleRange,
  GenerateSnippetResult,
  InitRequest,
  InitResult,
  Range as LspRange,
  PlanParamFate,
  PlanRenameResult,
  RenderTextResult,
  StepAtResult,
  StepGlob,
} from '@varar/server/protocol'
import {
  CodeAction,
  type CodeActionContext,
  CodeActionKind,
  type CodeActionProvider,
  commands,
  type ExtensionContext,
  languages,
  Position,
  Range,
  type Selection,
  type TextDocument,
  type TextEditor,
  ThemeColor,
  Uri,
  WorkspaceEdit,
  window,
  workspace,
} from 'vscode'
import {
  LanguageClient,
  type LanguageClientOptions,
  type Middleware,
  type ServerOptions,
  TransportKind,
} from 'vscode-languageclient/node'
import { STEP_FILES } from './step-files.ts'

let client: LanguageClient | undefined

export function activate(context: ExtensionContext): void {
  // The symlink installer (T8) mirrors `packages/vscode/` into
  // ~/.vscode/extensions/. Resolve the symlink before walking `..` so we land
  // at the real `packages/` directory. When the sibling @varar/server checkout
  // exists we are in dev: run the live LSP sources through tsx. Otherwise we
  // are a packaged .vsix: use the bundled server next to the extension.
  const extReal = realpathSync(context.extensionPath)
  const devServer = resolve(extReal, '..', 'server', 'dist', 'bin.js')
  let serverOptions: ServerOptions
  if (existsSync(devServer)) {
    // `@varar/varar`'s `exports.import` points at `src/index.ts` so we can run
    // tests without a build step. The LSP server reaches the core through that
    // same entry, so we need tsx to load `.ts` files at runtime.
    const tsxLoader = resolve(extReal, '..', '..', 'node_modules', 'tsx', 'dist', 'loader.mjs')
    const execArgv = ['--import', pathToFileURL(tsxLoader).href]
    serverOptions = {
      run: { module: devServer, transport: TransportKind.stdio, options: { execArgv } },
      debug: { module: devServer, transport: TransportKind.stdio, options: { execArgv } },
    }
  } else {
    const bundledServer = resolve(extReal, 'dist', 'server.mjs')
    // The .vsix ships no node_modules, so the grammar loader can't resolve
    // the tree-sitter wasm files from their packages. esbuild.mjs copies
    // them next to the bundle; point the loader at that directory.
    const bundledDir = resolve(extReal, 'dist')
    const options = { env: { ...process.env, VAR_GRAMMAR_DIR: bundledDir } }
    serverOptions = {
      run: { module: bundledServer, transport: TransportKind.stdio, options },
      debug: { module: bundledServer, transport: TransportKind.stdio, options },
    }
  }
  const clientOptions: LanguageClientOptions = {
    documentSelector: [
      { scheme: 'file', pattern: '**/*.md' },
      ...STEP_FILES.map((f) => ({ scheme: 'file', pattern: f.glob })),
    ],
    synchronize: {
      fileEvents: workspace.createFileSystemWatcher('**/.varar/**/*.json'),
    },
    middleware: stepRenameMiddleware(() => client),
  }
  client = new LanguageClient('varar', 'Varar', serverOptions, clientOptions)
  const started = client.start()
  registerGenerateStepDefinition(context, client, started)
  registerGenerateCodeAction(context)
  registerInit(context, client, started)
  registerExampleBoundaries(context, client, started)
}

// "Varar: Set Up This Project". The server plans and writes the setup; this
// side only asks which target when the project's files do not decide it, and
// shows what was done and what to run next.
function registerInit(
  context: ExtensionContext,
  lspClient: LanguageClient,
  started: Promise<void>,
): void {
  const output = window.createOutputChannel('Varar setup')
  const run = async (request: InitRequest): Promise<void> => {
    const result = await lspClient.sendRequest<InitResult | null>('var/init', request)
    if (result === null) {
      void window.showErrorMessage('Varar cannot set a project up from here.')
      return
    }
    if (!result.ok) {
      // More than one setup fits, or none: the person chooses. Offer the ones
      // the project looks like first, then every target.
      if (request.target !== undefined) {
        void window.showErrorMessage(`Varar: ${result.error}`)
        return
      }
      const likely = result.candidates.map((c) => ({ label: c.target, description: c.reason }))
      const rest = result.targets
        .filter((target) => !result.candidates.some((c) => c.target === target))
        .map((target) => ({ label: target, description: '' }))
      const picked = await window.showQuickPick([...likely, ...rest], {
        placeHolder: 'Which language and test framework does this project use?',
      })
      if (picked) await run({ target: picked.label })
      return
    }
    output.clear()
    output.appendLine(`Varar is set up for ${result.target}.`)
    output.appendLine('')
    output.append(result.report)
    output.show(true)
    const manual =
      result.manual.length > 0 ? ` ${result.manual.length} edit(s) are left for you.` : ''
    void window.showInformationMessage(
      `Varar is set up for ${result.target}.${manual} See the "Varar setup" output for what to run next.`,
    )
  }
  context.subscriptions.push(
    output,
    commands.registerCommand('varar.init', async () => {
      await started
      await run({})
    }),
  )
}

// A line above the first line of every example and one under its last, so it
// shows which paragraphs run together as one example. The server knows where
// they are; this asks again whenever it has reindexed, and for every editor
// that comes into view.
function registerExampleBoundaries(
  context: ExtensionContext,
  lspClient: LanguageClient,
  started: Promise<void>,
): void {
  const line = (borderWidth: string) =>
    window.createTextEditorDecorationType({
      isWholeLine: true,
      borderStyle: 'solid',
      borderWidth,
      borderColor: new ThemeColor('editorIndentGuide.activeBackground1'),
    })
  const start = line('1px 0 0 0')
  const end = line('0 0 1px 0')
  const only = line('1px 0 1px 0')
  const at = (n: number) => new Range(n, 0, n, 0)

  const draw = async (editor: TextEditor): Promise<void> => {
    const document = editor.document
    if (document.uri.scheme !== 'file' || !document.fileName.endsWith('.md')) return
    const examples = await lspClient.sendRequest<ReadonlyArray<ExampleRange>>('var/examples', {
      uri: document.uri.toString(),
    })
    // An example that no longer fits is of a text since changed: the next
    // answer is on its way.
    const fits = examples
      .map((e) => [e.range.start.line, e.range.end.line] as const)
      .filter(([first, last]) => first <= last && last < document.lineCount)
    editor.setDecorations(
      start,
      fits.filter(([first, last]) => first !== last).map(([first]) => at(first)),
    )
    editor.setDecorations(
      end,
      fits.filter(([first, last]) => first !== last).map(([, last]) => at(last)),
    )
    editor.setDecorations(
      only,
      fits.filter(([first, last]) => first === last).map(([first]) => at(first)),
    )
  }
  const drawAll = (): void => {
    for (const editor of window.visibleTextEditors) void draw(editor).catch(() => {})
  }

  context.subscriptions.push(start, end, only)
  void started.then(() => {
    context.subscriptions.push(
      lspClient.onNotification('var/didIndex', drawAll),
      window.onDidChangeVisibleTextEditors(drawAll),
    )
    drawAll()
  })
}

function toVscodeRange(r: LspRange): Range {
  return new Range(r.start.line, r.start.character, r.end.line, r.end.character)
}

function registerGenerateCodeAction(context: ExtensionContext): void {
  const provider: CodeActionProvider = {
    provideCodeActions(
      _document: TextDocument,
      range: Range | Selection,
      _context: CodeActionContext,
    ) {
      // Only offer the action when the user has actually selected text — no
      // keyword sniffing, no cursor-only triggering.
      if (range.isEmpty) return undefined
      const action = new CodeAction(
        'Generate Step Definition from Selection',
        CodeActionKind.RefactorExtract,
      )
      action.command = {
        command: 'varar.generateStepDefinition',
        title: 'Generate Step Definition',
      }
      return [action]
    },
  }
  context.subscriptions.push(
    languages.registerCodeActionsProvider({ scheme: 'file', pattern: '**/*.md' }, provider, {
      providedCodeActionKinds: [CodeActionKind.RefactorExtract],
    }),
  )
}

function registerGenerateStepDefinition(
  context: ExtensionContext,
  lspClient: LanguageClient,
  started: Promise<void>,
): void {
  const cmd = commands.registerCommand('varar.generateStepDefinition', async () => {
    const editor = window.activeTextEditor
    if (!editor) {
      void window.showInformationMessage('No active editor.')
      return
    }
    const text = editor.document.getText(editor.selection).trim()
    if (text.length === 0) {
      void window.showInformationMessage('Select the text to generate a step definition from.')
      return
    }
    await started
    const [snippet, stepGlobs] = await Promise.all([
      lspClient.sendRequest<GenerateSnippetResult>('var/generateSnippet', {
        text,
        uri: editor.document.uri.toString(),
        position: {
          line: editor.selection.start.line,
          character: editor.selection.start.character,
        },
      }),
      lspClient.sendRequest<ReadonlyArray<StepGlob>>('var/stepGlobs'),
    ])
    const stepFiles = await findStepFiles(stepGlobs, snippet.language)
    if (stepFiles.length === 0) {
      void window.showWarningMessage(
        `No ${snippet.language} steps files found in the workspace. Create one first, then re-run the command.`,
      )
      return
    }
    const pick = await window.showQuickPick(
      stepFiles.map((u) => ({ label: workspace.asRelativePath(u), uri: u })),
      { placeHolder: `Append "${snippet.expression}" to which steps file?` },
    )
    if (!pick) return
    await appendSnippet(pick.uri, snippet.fullCode)
    const doc = await workspace.openTextDocument(pick.uri)
    await window.showTextDocument(doc, { selection: new Range(doc.lineCount, 0, doc.lineCount, 0) })
  })
  context.subscriptions.push(cmd)
}

async function findStepFiles(
  stepGlobs: ReadonlyArray<StepGlob>,
  language: string,
): Promise<ReadonlyArray<Uri>> {
  // Use the workspace globs reported by the server when present (config-driven);
  // fall back to the convention if the config has no steps glob. The server
  // classifies each glob's language, so the client does no path sniffing.
  const globs = stepGlobs.length > 0 ? stepGlobs : STEP_FILES
  const patterns = globs.filter((g) => g.language === language).map((g) => g.glob)
  const seen = new Set<string>()
  const out: Uri[] = []
  for (const pattern of patterns) {
    const found = await workspace.findFiles(pattern, '**/node_modules/**')
    for (const u of found) {
      const key = u.toString()
      if (!seen.has(key)) {
        seen.add(key)
        out.push(u)
      }
    }
  }
  return out
}

async function appendSnippet(uri: Uri, snippet: string): Promise<void> {
  const doc = await workspace.openTextDocument(uri)
  const edit = new WorkspaceEdit()
  // Append at the very end of the file with a leading blank line separator.
  const sep = doc.lineCount > 0 && doc.lineAt(doc.lineCount - 1).text.length > 0 ? '\n\n' : '\n'
  const end = new Position(doc.lineCount, 0)
  edit.insert(uri, end, `${sep}${snippet}`)
  await workspace.applyEdit(edit)
  await doc.save()
}

// -----------------------------------------------------------------------------
// Rename: F2 on a matched step in .md OR on a step('...') expression
// literal in a step file triggers a cross-file refactor.
//
// The server advertises the standard rename, which refuses whatever needs an
// answer from the author. VS Code can ask, so this middleware replaces that
// provider's behaviour with the interactive flow over var/planRename: confirm
// a rename that captures explanation (#120), prompt per sentence for an added
// or retyped parameter. Middleware rather than a second provider, so F2 has
// exactly one answer.
// -----------------------------------------------------------------------------

function stepRenameMiddleware(getClient: () => LanguageClient | undefined): Middleware {
  const lspClient = (): LanguageClient => {
    const c = getClient()
    if (!c) throw new Error('The Varar language server is not running.')
    return c
  }
  return {
    async prepareRename(document, position) {
      const at = await lspClient().sendRequest<StepAtResult>('var/stepAt', {
        uri: document.uri.toString(),
        position: { line: position.line, character: position.character },
      })
      if (!at) {
        throw new Error(
          'Place the cursor on a matched step or a stimulus()/sensor() expression first.',
        )
      }
      // What VSCode pre-fills the inline editor with:
      //   - in .md: the matched substring (a sentence)
      //   - in .steps.ts: the cucumber expression literal WITHOUT its quotes
      if (document.fileName.endsWith('.md')) {
        const m = at.matches.find((m) => m.uri === document.uri.toString())
        if (!m) throw new Error('Internal: no match for the active document.')
        return {
          range: toVscodeRange(m.range),
          placeholder: document.getText(toVscodeRange(m.range)),
        }
      }
      const inner = innerStringRange(document, toVscodeRange(at.expressionRange))
      return { range: inner, placeholder: document.getText(inner) }
    },
    async provideRenameEdits(document, position, newName) {
      const plan = await lspClient().sendRequest<PlanRenameResult>('var/planRename', {
        uri: document.uri.toString(),
        position: { line: position.line, character: position.character },
        newName,
      })
      if (!plan.ok) throw new Error(plan.error)

      // A new expression can match sentences the old one did not: explanation
      // that would silently start running as an example (#120). Say which,
      // and only go ahead if the author says so.
      if (plan.captured.length > 0) {
        const where = plan.captured
          .map((c) => `${workspace.asRelativePath(Uri.parse(c.uri))}:${c.range.start.line + 1}`)
          .join('\n')
        const n = plan.captured.length
        const choice = await window.showWarningMessage(
          `This rename also makes ${n} more sentence${n === 1 ? '' : 's'} run as ${n === 1 ? 'an example' : 'examples'}.`,
          {
            modal: true,
            detail:
              `"${plan.newExpression}" also matches, at:\n${where}\n\n` +
              'If those sentences are explanation, reword them so they match no step, or pick a different expression.',
          },
          'Rename anyway',
        )
        if (choice !== 'Rename anyway') return undefined
      }

      const edit = new WorkspaceEdit()
      edit.replace(
        Uri.parse(plan.stepDef.uri),
        toVscodeRange(plan.stepDef.expressionInnerRange),
        plan.newExpression,
      )
      if (plan.handlerSync) {
        edit.replace(
          Uri.parse(plan.handlerSync.uri),
          toVscodeRange(plan.handlerSync.range),
          plan.handlerSync.newText,
        )
      }

      // Walk param fates in the NEW expression's order so we know what value
      // each new-side parameter wants. For each match, build the values list
      // and call the server-side renderer.
      const orderedNew = plan.paramFates
        .filter((f): f is Exclude<PlanParamFate, { kind: 'removed' }> => f.kind !== 'removed')
        .sort((a, b) => a.newIndex - b.newIndex)

      for (const site of plan.matches) {
        const relPath = workspace.asRelativePath(Uri.parse(site.uri))
        const values: string[] = []
        for (const fate of orderedNew) {
          if (fate.kind === 'kept' && fate.nameUnchanged) {
            values.push(site.paramValues[fate.oldIndex] ?? '')
            continue
          }
          // Prompt: either a brand-new parameter or a parameter whose TYPE
          // changed (old value not safely reusable). Cancellation aborts.
          const prompt =
            fate.kind === 'added'
              ? `Value for new {${fate.name}} in ${relPath}`
              : `Value for {${fate.newName}} (was {${(fate as { oldName: string }).oldName}} = ${
                  site.paramValues[(fate as { oldIndex: number }).oldIndex]
                }) in ${relPath}`
          const answer = await window.showInputBox({
            prompt,
            value:
              fate.kind === 'added'
                ? ''
                : (site.paramValues[(fate as { oldIndex: number }).oldIndex] ?? ''),
            ignoreFocusOut: true,
          })
          if (answer === undefined) {
            // User pressed Escape — abort the whole rename.
            return undefined
          }
          values.push(answer)
        }
        const rendered = await lspClient().sendRequest<RenderTextResult>(
          'var/renderExpressionText',
          {
            expression: plan.newExpression,
            values,
            oldExpression: plan.oldExpression,
            oldText: site.text,
          },
        )
        if (!rendered.ok) throw new Error(rendered.error)
        edit.replace(Uri.parse(site.uri), toVscodeRange(site.range), rendered.text)
      }
      return edit
    },
  }
}

function innerStringRange(document: TextDocument, fullRange: Range): Range {
  // The string-literal range from the TS AST includes the opening and closing
  // quote characters. Shrink it so the inline rename editor shows only the
  // expression text the user actually wants to edit.
  const text = document.getText(fullRange)
  if (text.length >= 2) {
    const first = text[0]
    const last = text[text.length - 1]
    if ((first === '"' || first === "'" || first === '`') && first === last) {
      return new Range(fullRange.start.translate(0, 1), fullRange.end.translate(0, -1))
    }
  }
  return fullRange
}

export async function deactivate(): Promise<void> {
  if (client) await client.stop()
}
