import { commonSteps } from '../shared.ts'
import type { InitPlan, InitTarget, ProjectView } from '../types.ts'
import {
  gradleBuild,
  gradleProject,
  gradleTestCommand,
  JUNIT_LAUNCHER,
  KOTLIN_STEPS,
  KOTLIN_STEPS_PATH,
  kotestSpec,
  kotlinFrameworks,
  STEPS_GLOB,
  varar,
} from './jvm.ts'

function plan(project: ProjectView, version: string): InitPlan {
  return {
    target: 'kotlin-kotest',
    steps: [
      ...commonSteps(project, STEPS_GLOB, KOTLIN_STEPS_PATH, KOTLIN_STEPS),
      kotestSpec(project),
      // Gradle has no command that adds a dependency, so the build file is
      // edited. dev.varar:kotest brings the Kotest runner with it.
      ...gradleBuild(project, [varar('kotlin', version), varar('kotest', version), JUNIT_LAUNCHER]),
    ],
    commands: [gradleTestCommand(project)],
  }
}

export const kotlinKotest: InitTarget = {
  id: 'kotlin-kotest',
  language: 'kotlin',
  // A Kotlin Gradle build, unless it names JUnit and not Kotest. One that names
  // both, or neither, fits kotlin-junit as well: the person chooses.
  detect: (project) => {
    const gradle = gradleProject(project)
    if (gradle === undefined || !gradle.kotlin) return undefined
    const { junit, kotest } = kotlinFrameworks(project)
    if (kotest) return `Kotest in ${gradle.file}`
    return junit ? undefined : `Kotlin in ${gradle.file}`
  },
  plan: (project, _checks, version) => plan(project, version),
}
