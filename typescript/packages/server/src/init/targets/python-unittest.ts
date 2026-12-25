import { createIfAbsent } from '../shared.ts'
import type { InitTarget } from '../types.ts'
import { detectUnittest, pythonPlan } from './python.ts'

// At the project root: `python -m unittest` discovers test*.py from there, and
// the adapter reads varar.config.json from the directory of this file.
const GLUE_PATH = 'test_varar.py'

const GLUE = `"""Turns every Markdown oath matched by varar.config.json into unittest tests."""

from varar_unittest import generate_tests

generate_tests(globals())
`

export const pythonUnittest: InitTarget = {
  id: 'python-unittest',
  language: 'python',
  detect: detectUnittest,
  plan: (project, _checks, version) =>
    pythonPlan(project, version, {
      target: 'python-unittest',
      adapter: 'varar-unittest',
      module: 'unittest',
      glue: [createIfAbsent(project, GLUE_PATH, GLUE)],
    }),
}
