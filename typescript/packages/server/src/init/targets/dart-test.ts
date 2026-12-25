import { commonSteps, createIfAbsent, insertAfterSole } from '../shared.ts'
import type { InitPlan, InitStep, InitTarget, ProjectView } from '../types.ts'

const STEPS_GLOB = 'test/varar/**/*.steps.dart'
const STEPS_PATH = 'test/varar/deep_thought.steps.dart'

const STEPS = `import 'package:varar/varar.dart';

final deepThought =
    steps()..sensor('life, the universe and everything is {int}', () => 42);
`

const MANIFEST = 'pubspec.yaml'
const GLUE_PATH = 'test/varar_test.dart'
const ADAPTER_IMPORT = "import 'package:varar_test/varar_test.dart';\n"
const STEPS_IMPORT = "import 'varar/deep_thought.steps.dart';\n"

// What differs between a Dart package and a Flutter app: the tool, the test
// package it brings, and how runVarar declares each example.
export type DartFlavour = {
  readonly id: string
  readonly tool: 'dart' | 'flutter'
  // The file that runs the oaths, for a project that has none.
  readonly glue: string
  // The manifest, for a directory that has none.
  readonly manifest: string
  // The test package the adapter runs under: its key in pubspec.yaml, and
  // what `pub add` is given to add it.
  readonly testPackage: string
  readonly testPackageArg: string
}

const DART: DartFlavour = {
  id: 'dart-test',
  tool: 'dart',
  glue: `${ADAPTER_IMPORT}
${STEPS_IMPORT}
// Runs every Markdown oath matched by varar.config.json — one test per
// example — through the package:test adapter. Dart has no
// import-for-side-effect, so each step file's steps are listed here.
//
//   dart test                        # one test per example
//   dart test --reporter expanded    # lists every example
//   VARAR_UPDATE=1 dart test         # accept drift
void main() => runVarar([deepThought]);
`,
  // The dependencies are left out: `dart pub add` adds them, the same way it
  // does for a package that was already there.
  manifest: `name: oaths
publish_to: none
environment:
  sdk: ^3.7.0
`,
  testPackage: 'test',
  testPackageArg: 'dev:test',
}

// Is `name` a key of one of the dependency maps? pubspec.yaml is read as
// lines: a dependency is an indented key, whichever map it sits in.
function dependsOn(manifest: string, name: string): boolean {
  return new RegExp(`^[ \\t]+${name}[ \\t]*:`, 'm').test(manifest)
}

// A Flutter app is the pubspec that takes a package from the Flutter SDK.
export function isFlutter(manifest: string): boolean {
  return /^[ \t]+sdk[ \t]*:[ \t]*flutter[ \t]*$/m.test(manifest)
}

// One `pub add` for everything the manifest lacks, or nothing.
function addCommand(
  flavour: DartFlavour,
  manifest: string,
  version: string,
): ReadonlyArray<string> {
  const missing = [
    ...(dependsOn(manifest, flavour.testPackage) ? [] : [flavour.testPackageArg]),
    ...(dependsOn(manifest, 'varar') ? [] : [`dev:varar@^${version}`]),
    ...(dependsOn(manifest, 'varar_test') ? [] : [`dev:varar_test@^${version}`]),
  ]
  // Quoted: a descriptor may hold spaces, and ^ is an escape in some shells.
  const args = missing.map((arg) => (/^[\w:]+$/.test(arg) ? arg : `"${arg}"`))
  return args.length === 0 ? [] : [`${flavour.tool} pub add ${args.join(' ')}`]
}

// Add the first steps to a runVarar the project already has. Deliberately
// narrow: the adapter import once, followed by a blank line, and one
// `runVarar([`. Any other shape is left for the person.
function wire(source: string): string | null {
  const anchor = `${ADAPTER_IMPORT}\n`
  const at = source.indexOf(anchor)
  if (at === -1) return null
  // Straight before another import the new one joins that block; before
  // anything else it needs its own blank line after it.
  const joins = source.startsWith('import ', at + anchor.length)
  const imported = insertAfterSole(source, anchor, joins ? STEPS_IMPORT : `${STEPS_IMPORT}\n`)
  if (imported === null) return null

  const CALL = 'runVarar(['
  const call = imported.indexOf(CALL)
  if (call === -1) return null
  // A list written one entry per line keeps that layout and its indentation.
  const indent = /^\n([ \t]+)\S/.exec(imported.slice(call + CALL.length))?.[1]
  const empty = imported.startsWith(']', call + CALL.length)
  return insertAfterSole(
    imported,
    CALL,
    indent !== undefined ? `\n${indent}deepThought,` : empty ? 'deepThought' : 'deepThought, ',
  )
}

function glue(project: ProjectView, flavour: DartFlavour): InitStep {
  const source = project.read(GLUE_PATH)
  if (source === undefined) return createIfAbsent(project, GLUE_PATH, flavour.glue)
  if (source.includes('deep_thought.steps.dart')) {
    return { kind: 'skip', path: GLUE_PATH, why: 'already runs the first steps' }
  }
  // The name the import brings in is the one the steps file declares. A
  // steps file that was already there may call it something else.
  const declared = (project.read(STEPS_PATH) ?? STEPS).includes('final deepThought')
  const wired = declared ? wire(source) : null
  if (wired !== null) {
    return { kind: 'update', path: GLUE_PATH, content: wired, what: 'added the first steps' }
  }
  return {
    kind: 'manual',
    path: GLUE_PATH,
    why: 'not a shape init can edit safely',
    snippet: `${STEPS_IMPORT}
// in the list given to runVarar([ … ]):
  deepThought,
`,
  }
}

export function planDart(flavour: DartFlavour, project: ProjectView, version: string): InitPlan {
  const manifest = project.read(MANIFEST)
  return {
    target: flavour.id,
    steps: [
      ...commonSteps(project, STEPS_GLOB, STEPS_PATH, STEPS),
      glue(project, flavour),
      ...(manifest === undefined
        ? [{ kind: 'create', path: MANIFEST, content: flavour.manifest } as const]
        : []),
    ],
    commands: [
      ...addCommand(flavour, manifest ?? flavour.manifest, version),
      `${flavour.tool} test`,
    ],
  }
}

export const dartTest: InitTarget = {
  id: DART.id,
  language: 'dart',
  // One manifest serves both Dart setups, and what it depends on tells them
  // apart: a Flutter app cannot run under plain `dart test`.
  detect: (project) => {
    const manifest = project.read(MANIFEST)
    return manifest === undefined || isFlutter(manifest) ? undefined : MANIFEST
  },
  plan: (project, _checks, version) => planDart(DART, project, version),
}
