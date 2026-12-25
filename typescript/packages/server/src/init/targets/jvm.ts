// What the four JVM targets share: the templates, and editing a Gradle build.
import { createIfAbsent } from '../shared.ts'
import type { InitStep, ProjectView } from '../types.ts'

// Step classes live in the package `varar`; the config names it with a wildcard.
export const STEPS_GLOB = 'varar.*'

// The JUnit the Varar adapters are built against.
export const JUNIT_VERSION = '6.1.3'

export const JAVA_STEPS_PATH = 'src/test/java/varar/DeepThoughtSteps.java'

export const JAVA_STEPS = `package varar;

import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;

public final class DeepThoughtSteps implements StepDefinitions<DeepThoughtSteps.Ctx> {

    record Ctx() implements State {}

    @Override
    public void register(Steps<Ctx> s) {
        s.state(Ctx::new);

        s.sensor("life, the universe and everything is {int}", (Ctx ctx, Integer answer) -> 42);
    }
}
`

const JAVA_SUITE_PATH = 'src/test/java/varar/RunVararTest.java'

const JAVA_SUITE = `package varar;

import org.junit.platform.suite.api.IncludeEngines;
import org.junit.platform.suite.api.SelectDirectories;
import org.junit.platform.suite.api.Suite;

/**
 * Maven Surefire and Gradle only discover class-based tests, so this {@code @Suite} is the
 * bridge that asks the JUnit Platform to run the {@code "varar"} engine over the oath corpus.
 * varar.config.json (in this project's root, the test working directory) decides which .md
 * files are oaths and which classes define the steps. The {@code *Test} suffix matters:
 * Surefire only scans classes matching its naming convention.
 */
@Suite
@IncludeEngines("varar")
@SelectDirectories(".")
public class RunVararTest {}
`

export const KOTLIN_STEPS_PATH = 'src/test/kotlin/varar/deep-thought.steps.kt'

export const KOTLIN_STEPS = `@file:JvmName("DeepThoughtSteps")

package varar

import dev.varar.kotlin.sensor
import dev.varar.kotlin.steps

val deepThoughtSteps = steps {
    sensor("life, the universe and everything is {int}") { _: Int -> 42 }
}
`

const KOTLIN_SUITE_PATH = 'src/test/kotlin/varar/RunVararTest.kt'

const KOTLIN_SUITE = `package varar

import org.junit.platform.suite.api.IncludeEngines
import org.junit.platform.suite.api.SelectDirectories
import org.junit.platform.suite.api.Suite

// Maven Surefire and Gradle only discover class-based tests, so this @Suite is
// the bridge that asks the JUnit Platform to run the "varar" engine over the oath
// corpus (the .md files in this project). varar.config.json decides which .md
// files are oaths and which classes define the steps. The
// *Test suffix matters under Maven: Surefire only scans classes matching its
// naming convention.
@Suite @IncludeEngines("varar") @SelectDirectories(".") class RunVararTest
`

const KOTEST_SPEC_PATH = 'src/test/kotlin/varar/ExamplesSpec.kt'

const KOTEST_SPEC = `package varar

import dev.varar.kotest.OathSpec

// OathSpec is a Kotest FunSpec: it loads varar.config.json from the given root
// (default: the test working directory), plans every matching Markdown oath,
// and registers one Kotest test per example. Being a plain class, it needs no
// discovery workarounds — Gradle finds it like any other Kotest spec.
class ExamplesSpec : OathSpec()
`

// The class the build tool discovers, which hands the oaths to Varar. A project
// that has one under another name must not get a second: every oath would run
// twice.
function glue(
  project: ProjectView,
  path: string,
  content: string,
  marker: RegExp,
  what: string,
): InitStep {
  const existing = [...project.paths]
    .filter((file) => file !== path && /(^|\/)src\/test\/.*\.(java|kt)$/.test(file))
    .sort()
    .find((file) => marker.test(project.read(file) ?? ''))
  return existing === undefined
    ? createIfAbsent(project, path, content)
    : { kind: 'skip', path, why: `${existing} already ${what}` }
}

const VARAR_ENGINE = /@IncludeEngines\(\s*"varar"\s*\)/

export const javaSuite = (project: ProjectView): InitStep =>
  glue(project, JAVA_SUITE_PATH, JAVA_SUITE, VARAR_ENGINE, 'runs the varar engine')

export const kotlinSuite = (project: ProjectView): InitStep =>
  glue(project, KOTLIN_SUITE_PATH, KOTLIN_SUITE, VARAR_ENGINE, 'runs the varar engine')

export const kotestSpec = (project: ProjectView): InitStep =>
  glue(project, KOTEST_SPEC_PATH, KOTEST_SPEC, /\bOathSpec\s*\(/, 'runs the oaths')

// A Gradle build without its comments: they say nothing about what the build
// does, and a commented-out block must not be taken for a real one. Strings are
// kept whole, since a glob like "**/*.md" or a URL holds comment markers.
function withoutComments(source: string): string {
  let out = ''
  let at = 0
  while (at < source.length) {
    const char = source[at] as string
    if (char === '"' || char === "'") {
      let end = at + 1
      while (end < source.length && source[end] !== char && source[end] !== '\n') {
        end += source[end] === '\\' ? 2 : 1
      }
      out += source.slice(at, end + 1)
      at = end + 1
    } else if (source.startsWith('//', at)) {
      const end = source.indexOf('\n', at)
      at = end === -1 ? source.length : end
    } else if (source.startsWith('/*', at)) {
      const end = source.indexOf('*/', at + 2)
      at = end === -1 ? source.length : end + 2
    } else {
      out += char
      at += 1
    }
  }
  return out
}

// --- Gradle -----------------------------------------------------------------

// Gradle reads build.gradle before build.gradle.kts when a project has both.
const GRADLE_FILES = ['build.gradle', 'build.gradle.kts'] as const

export function gradleFile(project: ProjectView): string | undefined {
  return GRADLE_FILES.find((file) => project.paths.has(file))
}

const KOTLIN_PLUGIN = /kotlin\(\s*"jvm"\s*\)|org\.jetbrains\.kotlin\.jvm|kotlin-gradle-plugin/

// The `java` plugin, however it is applied. The Kotlin plugin applies it too.
const JAVA_PLUGIN =
  /^\s*(`?java(-library)?`?|application)\s*$|\bid\s*\(?\s*["'](java|java-library|application)["']|apply\s+plugin:\s*["'](java|java-library|application)["']/m

export type GradleProject = { readonly file: string; readonly kotlin: boolean }

// A Gradle project, and whether it is a Kotlin one: by its plugin, or failing
// that by where its sources are.
export function gradleProject(project: ProjectView): GradleProject | undefined {
  const file = gradleFile(project)
  if (file === undefined) return undefined
  const build = withoutComments(project.read(file) ?? '')
  const kotlin =
    KOTLIN_PLUGIN.test(build) ||
    [...project.paths].some((path) => /^src\/(main|test)\/kotlin\/.*\.kt$/.test(path))
  return { file, kotlin }
}

// Which test framework a Kotlin build names. A version catalog counts: the
// build file may only say `libs.kotest`.
export function kotlinFrameworks(project: ProjectView): {
  readonly junit: boolean
  readonly kotest: boolean
} {
  const sources = [gradleFile(project), 'gradle/libs.versions.toml']
    .map((file) => (file === undefined ? '' : withoutComments(project.read(file) ?? '')))
    .join('\n')
  return {
    kotest: /kotest/i.test(sources),
    // Not the launcher: Kotest runs on the JUnit Platform and needs it too.
    junit: /junit-jupiter|junit-bom|junit-platform-suite|dev\.varar:junit|kotlin\(\s*"test/.test(
      sources,
    ),
  }
}

// A dependency line as both Gradle DSLs accept it: Groovy takes the
// parenthesised, double-quoted form that Kotlin requires.
export type GradleDependency = {
  // Its presence in the build file means the dependency is there.
  readonly marker: string
  // The line to add. `hasBom`: the build has a JUnit BOM, which sets versions.
  readonly line: (hasBom: boolean) => string
}

export const varar = (artifact: string, version: string): GradleDependency => ({
  marker: `dev.varar:${artifact}`,
  line: () => `testImplementation("dev.varar:${artifact}:${version}")`,
})

// The suite class needs the suite API; its version comes from the BOM, which is
// added when the build has none.
export const JUNIT_SUITE: ReadonlyArray<GradleDependency> = [
  {
    marker: 'junit-bom',
    line: () => `testImplementation(platform("org.junit:junit-bom:${JUNIT_VERSION}"))`,
  },
  {
    marker: 'junit-platform-suite',
    line: () => 'testImplementation("org.junit.platform:junit-platform-suite")',
  },
]

// Gradle does not bring a launcher of its own any more.
export const JUNIT_LAUNCHER: GradleDependency = {
  marker: 'junit-platform-launcher',
  line: (hasBom) =>
    `testRuntimeOnly("org.junit.platform:junit-platform-launcher${hasBom ? '' : `:${JUNIT_VERSION}`}")`,
}

// `vararOaths` is the marker that a build already has this.
const TEST_TASK_INPUTS = `    // The oaths, the config and the drift baseline are inputs of a Varar run, but
    // none of them is on the test classpath. Without this the task is UP-TO-DATE
    // after you edit an oath, and the suite never re-runs.
    inputs.files(fileTree("varar") { include("**/*.md") })
        .withPropertyName("vararOaths")
        .withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.file("varar.config.json")
        .withPropertyName("vararConfig")
        .withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.files("varar.lock")
        .withPropertyName("vararBaseline")
        .withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.property("vararUpdate", providers.environmentVariable("VARAR_UPDATE").orElse(""))
    inputs.property("vararGroup", providers.environmentVariable("VARAR_GROUP").orElse(""))
    // The run rewrites varar.lock, so a cached PASS could hide real drift.
    outputs.cacheIf { false }
`

function testTask(useJUnitPlatform: boolean): string {
  return `tasks.test {\n${useJUnitPlatform ? '    useJUnitPlatform()\n' : ''}${TEST_TASK_INPUTS}}\n`
}

function dependenciesBlock(lines: ReadonlyArray<string>): string {
  return `dependencies {\n${lines.map((line) => `    ${line}\n`).join('')}}\n`
}

function appendBlock(source: string, block: string): string {
  const sep = source.length === 0 ? '' : source.endsWith('\n') ? '\n' : '\n\n'
  return `${source}${sep}${block}`
}

// Add the lines at the end of the build's one top-level `dependencies {` block,
// or in a new block when it has none. Null when there are several, or the only
// one is nested (buildscript, subprojects): which one is meant is not ours to
// guess.
function addDependencies(source: string, lines: ReadonlyArray<string>): string | null {
  const blocks = [...source.matchAll(/\bdependencies\s*\{/g)]
  if (blocks.length === 0) return appendBlock(source, dependenciesBlock(lines))
  const opening = /^dependencies\s*\{[ \t]*\n/m.exec(source)
  if (blocks.length > 1 || opening === null) return null
  // The one block is commented out: there is nothing to add to.
  if (!/\bdependencies\s*\{/.test(withoutComments(source))) return null
  // A top-level block ends at the first brace in column one.
  const start = opening.index + opening[0].length
  const close = /^\}/m.exec(source.slice(start))
  if (close === null) return null
  const end = start + close.index
  // Indent like the block's own first line, or four spaces in an empty block.
  const indent = /^[ \t]+(?=\S)/.exec(source.slice(start, end))?.[0] ?? '    '
  return (
    source.slice(0, end) + lines.map((line) => `${indent}${line}\n`).join('') + source.slice(end)
  )
}

// The build file of a Gradle project: the dependencies a run needs, the JUnit
// Platform, and the oaths as inputs of the test task.
export function gradleBuild(
  project: ProjectView,
  wanted: ReadonlyArray<GradleDependency>,
): ReadonlyArray<InitStep> {
  const path = gradleFile(project)
  const source = path === undefined ? undefined : project.read(path)
  const all = (hasBom: boolean): string =>
    `${dependenciesBlock(wanted.map((dependency) => dependency.line(hasBom)))}\n${testTask(true)}`
  if (path === undefined || source === undefined) {
    return [
      {
        kind: 'manual',
        path: 'build.gradle.kts',
        why: 'there is no Gradle build here, and init does not invent one; `gradle init` does',
        snippet: all(wanted.some((dependency) => dependency.marker === 'junit-bom')),
      },
    ]
  }

  const code = withoutComments(source)
  const hasBom =
    code.includes('junit-bom') || wanted.some((dependency) => dependency.marker === 'junit-bom')
  const missing = wanted.filter((dependency) => !code.includes(dependency.marker))
  const lines = missing.map((dependency) => dependency.line(hasBom))
  const needsTask = !code.includes('vararOaths')
  if (missing.length === 0 && !needsTask) {
    return [{ kind: 'skip', path, why: 'already has what a run needs' }]
  }

  // `tasks.test` exists only where the java plugin is applied: a root build
  // that merely configures subprojects would stop loading.
  if (!JAVA_PLUGIN.test(code) && !KOTLIN_PLUGIN.test(code)) {
    return [
      {
        kind: 'manual',
        path,
        why: 'it applies neither the java nor the Kotlin JVM plugin, so it may not be the build that runs the tests',
        snippet: all(hasBom),
      },
    ]
  }

  const done: Array<string> = []
  const left: Array<string> = []
  let next = source
  if (missing.length > 0) {
    const edited = addDependencies(next, lines)
    if (edited === null) left.push(dependenciesBlock(lines))
    else {
      next = edited
      done.push(...missing.map((dependency) => dependency.marker))
    }
  }
  if (needsTask) {
    // Another test framework was chosen on purpose; two cannot both be set.
    if (/\buseTestNG\s*\(|\buseJUnit\s*\(/.test(code)) left.push(testTask(true))
    else {
      // A task may be configured more than once, so this never disturbs a
      // `tasks.test { … }` the build already has.
      const usesPlatform = code.includes('useJUnitPlatform')
      next = appendBlock(next, testTask(!usesPlatform))
      done.push(
        usesPlatform ? 'the oaths as test inputs' : 'useJUnitPlatform(), the oaths as test inputs',
      )
    }
  }
  return [
    ...(done.length > 0
      ? [{ kind: 'update', path, content: next, what: `added ${done.join(', ')}` } as const]
      : []),
    ...(left.length > 0
      ? [
          {
            kind: 'manual',
            path,
            why: 'not a shape init can edit safely',
            snippet: left.join('\n'),
          } as const,
        ]
      : []),
  ]
}

// The project's own wrapper when it has one: it pins the Gradle that works.
export function gradleTestCommand(project: ProjectView): string {
  return `${project.paths.has('gradlew') ? './gradlew' : 'gradle'} test`
}
