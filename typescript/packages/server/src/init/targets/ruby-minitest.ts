import { commonSteps, createIfAbsent, insertAfterSole } from '../shared.ts'
import type { InitPlan, InitStep, InitTarget, ProjectView } from '../types.ts'
import { bundleAdd, detectRuby, RAKEFILES, STEPS } from './ruby-shared.ts'

const BRIDGE_PATH = 'test/varar_test.rb'

// Minitest has no discovery of its own: a test file must generate the tests.
const BRIDGE = `# frozen_string_literal: true

require 'minitest/autorun'
require 'varar/minitest'

# Turn every Markdown oath matched by varar.config.json into Minitest tests —
# one Test subclass per oath, one test method per Markdown example.
# varar.config.json lives at the project root (the parent of test/).
Varar::Minitest.generate_tests(Object, root: File.expand_path('..', __dir__))
`

const TEST_TASK = `require 'rake/testtask'

Rake::TestTask.new(:test) do |t|
  t.test_files = ['${BRIDGE_PATH}']
  t.warning = false
end
`

const RAKEFILE = `# frozen_string_literal: true

${TEST_TASK}
task default: :test
`

// Does a file glob as Rake's FileList reads it match the bridge? Only `*` and
// `**/` are understood; any other pattern counts as no match, which leaves
// the file to the person rather than assuming the bridge is run.
function matchesBridge(glob: string): boolean {
  const pattern = glob
    .replace(/[.+^$()|[\]{}\\?]/g, '\\$&')
    .replace(/\*\*\//g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replaceAll('\u0000', '(?:.*/)?')
  return new RegExp(`^${pattern}$`).test(BRIDGE_PATH)
}

// The file lists of a test task: quoted strings on the lines that set them.
function runsBridge(source: string): boolean {
  return source
    .split('\n')
    .filter((line) => /\b(pattern|test_files|FileList)\b/.test(line) && !/^\s*#/.test(line))
    .flatMap((line) => [...line.matchAll(/(['"])([^'"]*)\1/g)].map((match) => match[2] ?? ''))
    .some(matchesBridge)
}

// `rake test` must run the bridge. Two shapes are edited, both narrow:
//
// - a Rakefile with nothing about tests in it, and nothing that pulls tasks in
//   from elsewhere: the test task is added at the end;
// - one `Rake::TestTask` named test whose files are `t.test_files =
//   FileList[…]`: the bridge joins the list.
//
// Anything else gets the snippet. A second `test` task would not replace the
// first, it would run alongside it, so a guess here changes what `rake test`
// means for the project.
function rakefile(project: ProjectView): InitStep {
  const path = RAKEFILES.find((file) => project.paths.has(file))
  const source = path === undefined ? undefined : project.read(path)
  if (path === undefined || source === undefined) {
    return { kind: 'create', path: 'Rakefile', content: RAKEFILE }
  }
  if (source.includes('Rake::TestTask') && runsBridge(source)) {
    return { kind: 'skip', path, why: `its test task already runs ${BRIDGE_PATH}` }
  }
  if (!source.includes('Rake::TestTask')) {
    const elsewhere = /test|\b(load_tasks|import|load)\b|\.rake\b|^__END__$/im
    if (elsewhere.test(source)) {
      return {
        kind: 'manual',
        path,
        why: 'cannot tell whether it already has a test task',
        snippet: TEST_TASK,
      }
    }
    const sep = source.length === 0 ? '' : source.endsWith('\n') ? '\n' : '\n\n'
    return {
      kind: 'update',
      path,
      content: `${source}${sep}${TEST_TASK}`,
      what: 'added a test task',
    }
  }
  const NEW = 'Rake::TestTask.new'
  const at = source.indexOf(NEW)
  const named = /^(\(\s*(:test|'test'|"test")\s*\)|\s*(do\b|\{))/.test(
    source.slice(at + NEW.length),
  )
  const joined =
    insertAfterSole(source, NEW, '') === null || !named
      ? null
      : insertAfterSole(source, 't.test_files = FileList[', `'${BRIDGE_PATH}', `)
  if (joined !== null) {
    return { kind: 'update', path, content: joined, what: `added ${BRIDGE_PATH} to the test task` }
  }
  return {
    kind: 'manual',
    path,
    why: 'its test task is not a shape init can edit safely',
    snippet: `# in the Rake::TestTask that \`rake test\` runs, add the bridge to its files:
  t.test_files = FileList['test/**/*_test.rb', '${BRIDGE_PATH}']
`,
  }
}

function plan(project: ProjectView, version: string): InitPlan {
  return {
    target: 'ruby-minitest',
    steps: [
      ...commonSteps(
        project,
        'test/varar/**/*.steps.rb',
        'test/varar/deep_thought.steps.rb',
        STEPS,
      ),
      createIfAbsent(project, BRIDGE_PATH, BRIDGE),
      rakefile(project),
    ],
    // `bundle exec` only sees gems of the bundle, and varar-minitest does not
    // bring rake.
    commands: [
      ...bundleAdd(project, [{ name: 'varar-minitest', version }, { name: 'rake' }]),
      'bundle exec rake test',
    ],
  }
}

export const rubyMinitest: InitTarget = {
  id: 'ruby-minitest',
  language: 'ruby',
  detect: (project) => detectRuby(project, 'minitest'),
  plan: (project, _checks, version) => plan(project, version),
}
