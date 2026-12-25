import { commonSteps } from '../shared.ts'
import type { InitPlan, InitTarget, ProjectView } from '../types.ts'
import {
  gradleBuild,
  gradleProject,
  gradleTestCommand,
  JAVA_STEPS,
  JAVA_STEPS_PATH,
  JUNIT_LAUNCHER,
  JUNIT_SUITE,
  javaSuite,
  STEPS_GLOB,
  varar,
} from './jvm.ts'

function plan(project: ProjectView, version: string): InitPlan {
  return {
    target: 'java-junit-gradle',
    steps: [
      ...commonSteps(project, STEPS_GLOB, JAVA_STEPS_PATH, JAVA_STEPS),
      javaSuite(project),
      // Gradle has no command that adds a dependency, so the build file is edited.
      ...gradleBuild(project, [varar('junit', version), ...JUNIT_SUITE, JUNIT_LAUNCHER]),
    ],
    commands: [gradleTestCommand(project)],
  }
}

export const javaJunitGradle: InitTarget = {
  id: 'java-junit-gradle',
  language: 'java',
  // A Gradle build that is not a Kotlin one. Kotlin projects have their own
  // targets, whose step files are Kotlin.
  detect: (project) => {
    const gradle = gradleProject(project)
    return gradle === undefined || gradle.kotlin ? undefined : gradle.file
  },
  plan: (project, _checks, version) => plan(project, version),
}
