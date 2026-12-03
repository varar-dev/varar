// The step-definition files the extension knows by convention, one entry per
// language: which open files it syncs to the language server, and where the
// snippet command looks for a step file when the config names no steps glob.
// `language` is the tree-sitter LanguageId the server reports — which is also
// VS Code's language id, so `onLanguage:<language>` in package.json activates
// on it. language-coverage.test.ts holds this list and those activation events
// to languages.json, so a new port can't be left out (#164).
export const STEP_FILES: ReadonlyArray<{ readonly glob: string; readonly language: string }> = [
  { glob: '**/*.steps.ts', language: 'typescript' },
  { glob: '**/*.steps.py', language: 'python' },
  { glob: '**/*.steps.kt', language: 'kotlin' },
  { glob: '**/*Steps.java', language: 'java' },
  { glob: '**/*.steps.rb', language: 'ruby' },
  { glob: '**/*.steps.rs', language: 'rust' },
  { glob: '**/*.steps.cs', language: 'csharp' },
  { glob: '**/*.steps.go', language: 'go' },
  { glob: '**/*.steps.dart', language: 'dart' },
]
