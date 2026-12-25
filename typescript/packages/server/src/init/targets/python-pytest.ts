import type { InitStep, InitTarget, ProjectView } from '../types.ts'
import { detectPytest, pythonPlan } from './python.ts'

// pytest needs no glue file: installing pytest-varar is the integration. What
// can still keep the oaths from running is `testpaths`: pytest then collects
// only under the paths it lists, and a run that never visits varar/ is green
// while testing nothing.

type ConfigFile = { readonly path: string; readonly source: string; readonly toml: boolean }

// The files pytest reads its configuration from, in pytest's own order; the
// first that holds a pytest configuration is the only one it uses. The ones
// shared with other tools count only when they have pytest's section.
const CONFIG_FILES: ReadonlyArray<{
  readonly path: string
  readonly toml: boolean
  readonly section?: RegExp
}> = [
  { path: 'pytest.toml', toml: true },
  { path: '.pytest.toml', toml: true },
  { path: 'pytest.ini', toml: false },
  { path: '.pytest.ini', toml: false },
  { path: 'pyproject.toml', toml: true, section: /^\[tool\.pytest(\.ini_options)?\]/m },
  { path: 'tox.ini', toml: false, section: /^\[pytest\]/m },
  { path: 'setup.cfg', toml: false, section: /^\[tool:pytest\]/m },
]

function pytestConfig(project: ProjectView): ConfigFile | undefined {
  for (const { path, toml, section } of CONFIG_FILES) {
    const source = project.read(path)
    if (source !== undefined && (section === undefined || section.test(source))) {
      return { path, source, toml }
    }
  }
  return undefined
}

// Does one of these paths already take pytest to varar/?
function collectsOaths(entries: ReadonlyArray<string>): boolean {
  return entries
    .map((entry) => entry.replace(/^\.\//, '').replace(/\/+$/, ''))
    .some((entry) => entry === '' || entry === '.' || entry === 'varar')
}

type Edit = 'covered' | 'unrecognised' | { readonly content: string }

// Narrow on purpose: the one `testpaths` line of the file, a list of plain
// strings closed on that same line. Anything else is left to the person.
function addToToml(source: string, line: string): Edit {
  const match = /^([ \t]*testpaths[ \t]*=[ \t]*\[)([^\]\n#]*)(\][ \t]*(?:#.*)?)$/.exec(line)
  if (match === null) return 'unrecognised'
  const [, open = '', body = '', close = ''] = match
  const items = body
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '')
  const strings = items.map((item) => /^(["'])([^"'\\]*)\1$/.exec(item))
  if (strings.some((item) => item === null)) return 'unrecognised'
  // An empty list is no restriction: pytest collects from where it is run.
  if (items.length === 0 || collectsOaths(strings.map((item) => item?.[2] ?? ''))) return 'covered'
  // The quotes the list already uses.
  const quote = strings[0]?.[1] ?? '"'
  const edited = `${open}${body.replace(/,?\s*$/, '')}, ${quote}varar${quote}${close}`
  return { content: source.replace(line, edited) }
}

// The ini spelling: paths separated by spaces on the line of the key. A value
// that carries on over indented lines, or holds a comment, is not edited.
function addToIni(source: string, line: string): Edit {
  const match = /^testpaths[ \t]*[=:][ \t]*([^\s#;][^#;\n]*)$/.exec(line)
  const after = source.slice(source.indexOf(line) + line.length)
  if (match === null || /^\n[ \t]+\S/.test(after)) return 'unrecognised'
  if (collectsOaths((match[1] ?? '').trim().split(/\s+/))) return 'covered'
  return { content: source.replace(line, `${line.trimEnd()} varar`) }
}

function testpaths(project: ProjectView): ReadonlyArray<InitStep> {
  const config = pytestConfig(project)
  if (config === undefined) return []
  const { path, source, toml } = config
  const lines = source.split('\n').filter((line) => /^[ \t]*testpaths[ \t]*[=:]/.test(line))
  const [line, ...others] = lines
  // No testpaths: pytest collects from the project root, varar/ included.
  if (line === undefined) return []
  const edit = others.length > 0 ? 'unrecognised' : (toml ? addToToml : addToIni)(source, line)
  if (edit === 'covered') return [{ kind: 'skip', path, why: 'testpaths already covers varar/' }]
  if (edit === 'unrecognised') {
    return [
      {
        kind: 'manual',
        path,
        why: 'pytest only collects under testpaths, and this one is not a shape init can edit safely',
        snippet: toml ? 'testpaths = [ …, "varar" ]' : 'testpaths = … varar',
      },
    ]
  }
  return [{ kind: 'update', path, content: edit.content, what: 'added varar to testpaths' }]
}

export const pythonPytest: InitTarget = {
  id: 'python-pytest',
  language: 'python',
  detect: detectPytest,
  plan: (project, _checks, version) =>
    pythonPlan(project, version, {
      target: 'python-pytest',
      adapter: 'pytest-varar',
      module: 'pytest',
      glue: testpaths(project),
    }),
}
