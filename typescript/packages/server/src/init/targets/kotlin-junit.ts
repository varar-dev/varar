import { commonSteps } from '../shared.ts'
import type { InitPlan, InitTarget, ProjectView } from '../types.ts'
import {
  gradleBuild,
  gradleProject,
  gradleTestCommand,
  JUNIT_LAUNCHER,
  JUNIT_SUITE,
  KOTLIN_STEPS,
  KOTLIN_STEPS_PATH,
  kotlinFrameworks,
  kotlinSuite,
  STEPS_GLOB,
  varar,
} from './jvm.ts'

function plan(project: ProjectView, version: string): InitPlan {
  return {
    target: 'kotlin-junit',
    steps: [
      ...commonSteps(project, STEPS_GLOB, KOTLIN_STEPS_PATH, KOTLIN_STEPS),
      kotlinSuite(project),
      // Gradle has no command that adds a dependency, so the build file is edited.
      ...gradleBuild(project, [
        varar('kotlin', version),
        varar('junit', version),
        ...JUNIT_SUITE,
        JUNIT_LAUNCHER,
      ]),
    ],
    commands: [gradleTestCommand(project)],
  }
}

export const kotlinJunit: InitTarget = {
  id: 'kotlin-junit',
  language: 'kotlin',
  // A Kotlin Gradle build, unless it names Kotest and not JUnit. One that names
  // both, or neither, fits kotlin-kotest as well: the person chooses.
  detect: (project) => {
    const gradle = gradleProject(project)
    if (gradle === undefined || !gradle.kotlin) return undefined
    const { junit, kotest } = kotlinFrameworks(project)
    if (junit) return `JUnit in ${gradle.file}`
    return kotest ? undefined : `Kotlin in ${gradle.file}`
  },
  plan: (project, _checks, version) => plan(project, version),
}
