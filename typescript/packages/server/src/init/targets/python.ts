// What the two Python targets share: the first steps file, how a project
// records its dependencies, and the evidence that tells pytest from unittest.
import { commonSteps } from '../shared.ts'
import type { InitPlan, InitStep, ProjectView } from '../types.ts'

const STEPS_GLOB = 'tests/varar/**/*.steps.py'
const STEPS_PATH = 'tests/varar/deep_thought.steps.py'

const STEPS = `from varar import steps

param, stimulus, sensor = steps()


@sensor("life, the universe and everything is {int}")
def _(state, answer):
    return 42
`

// Root files only: a requirements file deeper down belongs to something else.
const REQUIREMENTS = /^[\w.-]*requirements[\w.-]*\.txt$/

// The files a Python project declares itself and its dependencies in.
function manifests(project: ProjectView): ReadonlyArray<string> {
  return [
    ...['pyproject.toml', 'setup.py', 'setup.cfg'].filter((path) => project.paths.has(path)),
    ...[...project.paths].filter((path) => REQUIREMENTS.test(path)).sort(),
  ]
}

// The first manifest that mentions the package. PyPI names compare equal
// across `-`, `_` and `.`, and a longer name (pytest-varar-x) is another one.
function declaredIn(project: ProjectView, name: string): string | undefined {
  const pattern = new RegExp(`(?<![\\w.-])${name.replace(/-/g, '[-_.]')}(?![\\w-])`, 'i')
  return manifests(project).find((path) => pattern.test(project.read(path) ?? ''))
}

const TEST_FILE = /(^|\/)(test[^/]*|[^/]*_test)\.py$/
const IMPORTS_UNITTEST = /^[ \t]*(import unittest\b|from unittest import (?!mock\b))/m
// Enough to find a test that imports unittest without reading a whole tree.
const MAX_TEST_FILES = 100

// Why this is a pytest project, or undefined when nothing says so.
function pytestEvidence(project: ProjectView): string | undefined {
  const own = ['pytest.ini', 'conftest.py', 'tests/conftest.py', 'test/conftest.py'].find((path) =>
    project.paths.has(path),
  )
  if (own !== undefined) return own
  // Any word `pytest` counts: a plugin (pytest-cov) says as much as pytest.
  const named = [...manifests(project), 'tox.ini'].find((path) =>
    /\bpytest\b/.test(project.read(path) ?? ''),
  )
  return named === undefined ? undefined : `pytest in ${named}`
}

function unittestEvidence(project: ProjectView): string | undefined {
  const test = [...project.paths]
    .filter((path) => TEST_FILE.test(path))
    .sort()
    .slice(0, MAX_TEST_FILES)
    .find((path) => IMPORTS_UNITTEST.test(project.read(path) ?? ''))
  return test === undefined ? undefined : `unittest in ${test}`
}

// The adapter a project already depends on settles it. Otherwise pytest runs
// unittest's tests too, so evidence of pytest wins; and a Python project that
// shows neither fits both, which is a question for the person.
export function detectPytest(project: ProjectView): string | undefined {
  const evidence = pytestEvidence(project)
  if (evidence !== undefined) return evidence
  if (declaredIn(project, 'varar-unittest') !== undefined) return undefined
  return unittestEvidence(project) === undefined ? manifests(project)[0] : undefined
}

export function detectUnittest(project: ProjectView): string | undefined {
  const adapter = declaredIn(project, 'varar-unittest')
  if (adapter !== undefined) return `varar-unittest in ${adapter}`
  if (pytestEvidence(project) !== undefined) return undefined
  return unittestEvidence(project) ?? manifests(project)[0]
}

type Dependency = {
  readonly steps: ReadonlyArray<InitStep>
  // Commands that add the adapter, then the prefix a test command runs under.
  readonly add: ReadonlyArray<string>
  readonly run: string
}

// uv and Poetry each have a command that records a dependency, so the
// manifest is theirs to edit. pip has none: it gets installed, and the line
// for the requirements file is handed over, because which of a project's
// requirements files is hand-written is not init's guess to make.
function dependency(project: ProjectView, name: string, version: string): Dependency {
  const requirement = `${name}>=${version}`
  const declared = declaredIn(project, name) !== undefined
  const pyproject = project.read('pyproject.toml')
  if (project.paths.has('poetry.lock') || /^\[tool\.poetry[.\]]/m.test(pyproject ?? '')) {
    return {
      steps: [],
      add: declared ? [] : [`poetry add --group dev "${requirement}"`],
      run: 'poetry run ',
    }
  }
  const files = manifests(project)
  const [recorded] = files
  if (pyproject !== undefined || recorded === undefined) {
    return {
      steps: [],
      add: declared
        ? []
        : [...(pyproject === undefined ? ['uv init --bare'] : []), `uv add --dev "${requirement}"`],
      run: 'uv run ',
    }
  }
  if (declared) return { steps: [], add: [], run: '' }
  // The requirements file for development, when the project keeps one.
  const path =
    files.find((file) => REQUIREMENTS.test(file) && /dev|test/.test(file)) ??
    files.find((file) => REQUIREMENTS.test(file)) ??
    recorded
  return {
    steps: [
      {
        kind: 'manual',
        path,
        why: 'pip has no command that records a dependency',
        snippet: requirement,
      },
    ],
    add: [`pip install "${requirement}"`],
    run: '',
  }
}

export type PythonSetup = {
  readonly target: string
  // The adapter's name on PyPI.
  readonly adapter: string
  // What `python -m` runs: also how the suite starts without uv or Poetry.
  readonly module: 'pytest' | 'unittest'
  // The test-framework files and edits, after the common ones.
  readonly glue: ReadonlyArray<InitStep>
}

export function pythonPlan(project: ProjectView, version: string, setup: PythonSetup): InitPlan {
  const { steps, add, run } = dependency(project, setup.adapter, version)
  // pytest installs a command of its own; under plain pip `python -m` is the
  // spelling that finds the project's own modules.
  const test = setup.module === 'pytest' && run !== '' ? 'pytest' : `python -m ${setup.module}`
  return {
    target: setup.target,
    steps: [...commonSteps(project, STEPS_GLOB, STEPS_PATH, STEPS), ...setup.glue, ...steps],
    commands: [...add, `${run}${test}`],
  }
}
