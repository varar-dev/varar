import { commonSteps, insertAfterSole } from '../shared.ts'
import type { InitPlan, InitStep, InitTarget, ProjectView } from '../types.ts'

const STEPS_GLOB = '*.steps.go'
const STEPS_PATH = 'deep_thought.steps.go'
const REGISTRY_PATH = 'steps.go'
const CTX_PATH = 'ctx.go'
const TEST_PATH = 'varar_test.go'
const MANIFEST = 'go.mod'
const MODULE = 'github.com/varar-dev/varar/go'

const NEW_STEPS = 's := varar.NewSteps[Ctx]()'
const REGISTER = 'registerDeepThought(s)'

function stepsFile(pkg: string): string {
  return `package ${pkg}

import "${MODULE}/varar"

func registerDeepThought(s *varar.Steps[Ctx]) {
	s.Sensor("life, the universe and everything is {int}", func(ctx Ctx, answer int) (int, error) {
		return 42, nil
	})
}
`
}

// Go has no import for side effect: each step file has a register func, and
// BuildRegistry threads one builder through them all.
function registryFile(pkg: string): string {
  return `package ${pkg}

import (
	"${MODULE}/core"
	"${MODULE}/varar"
)

// BuildRegistry threads one Steps builder through every oath's register func.
// A new step file needs a line here.
func BuildRegistry() core.Registry {
	${NEW_STEPS}
	${REGISTER}
	return s.Registry()
}

// Context is the fresh initial state per step file, so oaths never see each
// other's.
func Context(file string) any {
	return Ctx{}
}
`
}

function ctxFile(pkg: string): string {
  return `package ${pkg}

// Ctx is this project's step state: a plain struct every handler takes and
// returns. A stimulus returns the whole next Ctx rather than mutating.
type Ctx struct{}
`
}

function testFile(pkg: string, module: string): string {
  return `package ${pkg}_test

import (
	"testing"

	${pkg} "${module}"
	"${MODULE}/gotest"
)

// TestVarar runs every Markdown oath matched by varar.config.json as a Go
// subtest — one per example — through the gotest adapter.
//
//	go test                                  # one subtest per example, all green
//	go test -v                               # lists every example
//	go test -run 'TestVarar/yahtzee'         # run a single oath
//	VARAR_UPDATE=1 go test                     # accept drift
func TestVarar(t *testing.T) {
	gotest.Run(t, ".", ${pkg}.BuildRegistry, ${pkg}.Context)
}
`
}

type GoPackage = {
  readonly manifest: string
  // The import path of the root package.
  readonly module: string
  readonly name: string
  // The root package's own files, tests left out.
  readonly sources: ReadonlyArray<string>
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/

// The root package init can set up, or why it cannot. Its name is read from
// the project's own files; only a module with none yet gets one from its path.
function goPackage(project: ProjectView): GoPackage | string {
  const manifest = project.read(MANIFEST)
  if (manifest === undefined) return 'there is no go.mod'
  const module = /^module\s+"?([^\s"]+)"?\s*(\/\/.*)?$/m.exec(manifest)?.[1]
  if (module === undefined) return 'go.mod names no module'
  const sources = [...project.paths]
    .filter((path) => !path.includes('/') && path.endsWith('.go') && !path.endsWith('_test.go'))
    .sort()
  const names = new Set<string>()
  for (const path of sources) {
    const source = project.read(path) ?? ''
    // A file the build leaves out (a generator, say) is often `package main`.
    if (/^\/\/go:build ignore\b/m.test(source) || /^\/\/ \+build ignore\b/m.test(source)) continue
    const name = /^package\s+([A-Za-z_][A-Za-z0-9_]*)/m.exec(source)?.[1]
    if (name !== undefined) names.add(name)
  }
  if (names.size > 1) {
    return `the root package has more than one name (${[...names].sort().join(', ')})`
  }
  const [declared] = names
  if (declared !== undefined) return { manifest, module, name: declared, sources }
  // No file yet: Go's convention is the last element of the import path, with
  // a major-version suffix left off.
  const elements = module.split('/').filter((element) => !/^v[0-9]+$/.test(element))
  const name = elements.at(-1)?.replace(/[-.]/g, '_')
  if (name === undefined || !IDENTIFIER.test(name)) {
    return 'init cannot tell what the root package is called'
  }
  return { manifest, module, name, sources }
}

const MANUAL = 'not a shape init can edit safely'

// The file that holds what `declares` finds, wherever the project keeps it.
function holder(project: ProjectView, files: ReadonlyArray<string>, declares: RegExp) {
  return files.find((path) => declares.test(project.read(path) ?? ''))
}

function registry(project: ProjectView, pkg: GoPackage): InitStep {
  const path = holder(project, pkg.sources, /^func BuildRegistry\(/m)
  if (path === undefined) {
    const content = registryFile(pkg.name)
    return project.paths.has(REGISTRY_PATH)
      ? {
          kind: 'manual',
          path: REGISTRY_PATH,
          why: 'it exists and has no BuildRegistry',
          snippet: content,
        }
      : { kind: 'create', path: REGISTRY_PATH, content }
  }
  const source = project.read(path) ?? ''
  if (source.includes('registerDeepThought(')) {
    return { kind: 'skip', path, why: 'already registers the deep thought steps' }
  }
  // Only the builder init writes is an anchor it can be sure of.
  const wired = insertAfterSole(source, NEW_STEPS, `\n\t${REGISTER}`)
  return wired === null
    ? { kind: 'manual', path, why: MANUAL, snippet: `// inside BuildRegistry():\n\t${REGISTER}\n` }
    : { kind: 'update', path, content: wired, what: 'registered the deep thought steps' }
}

function ctx(project: ProjectView, pkg: GoPackage): InitStep {
  const path = holder(project, pkg.sources, /^type Ctx\b/m)
  if (path !== undefined) return { kind: 'skip', path, why: 'already declares Ctx' }
  const content = ctxFile(pkg.name)
  return project.paths.has(CTX_PATH)
    ? { kind: 'manual', path: CTX_PATH, why: 'it exists and declares no Ctx', snippet: content }
    : { kind: 'create', path: CTX_PATH, content }
}

function test(project: ProjectView, pkg: GoPackage): InitStep {
  const tests = [...project.paths]
    .filter((path) => !path.includes('/') && path.endsWith('_test.go'))
    .sort()
  const path = holder(project, tests, /\bgotest\.Run\(/)
  if (path !== undefined) return { kind: 'skip', path, why: 'already runs the oaths' }
  const content = testFile(pkg.name, pkg.module)
  return project.paths.has(TEST_PATH)
    ? {
        kind: 'manual',
        path: TEST_PATH,
        why: 'it exists and does not run the oaths',
        snippet: content,
      }
    : { kind: 'create', path: TEST_PATH, content }
}

const TEST_COMMAND = 'go test -count=1 ./...'

function plan(project: ProjectView, version: string): InitPlan {
  const pkg = goPackage(project)
  if (typeof pkg === 'string') {
    // Every Go file starts with the package name, so none can be written yet:
    // the config, the oath and the git files are all that is certain.
    const common = commonSteps(project, STEPS_GLOB, STEPS_PATH, '')
    return {
      target: 'go-gotest',
      steps: [
        ...common.filter((step) => step.path !== STEPS_PATH),
        pkg.includes('go.mod')
          ? {
              kind: 'manual',
              path: MANIFEST,
              why: `${pkg}, so init cannot write the Go files`,
              snippet: 'go mod init <module path>   # then run init again',
            }
          : {
              kind: 'manual',
              path: STEPS_PATH,
              why: `${pkg}, so init cannot write the Go files`,
              snippet: stepsFile('<package>'),
            },
      ],
      commands: [TEST_COMMAND],
    }
  }
  // A `require` line, alone or inside a block; a replace alone does not count.
  const required = new RegExp(`^\\s*(require\\s+)?${MODULE.replaceAll('.', '\\.')}\\s+v`, 'm').test(
    pkg.manifest,
  )
  return {
    target: 'go-gotest',
    steps: [
      ...commonSteps(project, STEPS_GLOB, STEPS_PATH, stepsFile(pkg.name)),
      ctx(project, pkg),
      registry(project, pkg),
      test(project, pkg),
    ],
    commands: [
      // The module, then the sums of what its packages import: `go get` of a
      // module records only the module itself.
      ...(required ? [] : [`go get ${MODULE}@v${version}`, 'go mod tidy']),
      TEST_COMMAND,
    ],
  }
}

export const goGotest: InitTarget = {
  id: 'go-gotest',
  language: 'go',
  detect: (project) => (project.paths.has(MANIFEST) ? MANIFEST : undefined),
  plan: (project, _checks, version) => plan(project, version),
}
