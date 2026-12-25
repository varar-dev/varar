// The setups `init` knows, one per sample project in examples/.

import { csharpVstest } from './targets/csharp-vstest.ts'
import { dartTest } from './targets/dart-test.ts'
import { flutterTest } from './targets/flutter-test.ts'
import { goGotest } from './targets/go-gotest.ts'
import { javaJunitGradle } from './targets/java-junit-gradle.ts'
import { javaJunitMaven } from './targets/java-junit-maven.ts'
import { kotlinJunit } from './targets/kotlin-junit.ts'
import { kotlinKotest } from './targets/kotlin-kotest.ts'
import { pythonPytest } from './targets/python-pytest.ts'
import { pythonUnittest } from './targets/python-unittest.ts'
import { rubyMinitest } from './targets/ruby-minitest.ts'
import { rubyRspec } from './targets/ruby-rspec.ts'
import { rustCargotest } from './targets/rust-cargotest.ts'
import { typescriptVitest } from './targets/typescript-vitest.ts'
import type { InitChecks, InitPlan, InitStep, InitTarget, ProjectView } from './types.ts'

export type { InitChecks, InitPlan, InitTarget, ProjectView } from './types.ts'

export const TARGETS: ReadonlyArray<InitTarget> = [
  typescriptVitest,
  pythonPytest,
  pythonUnittest,
  rubyRspec,
  rubyMinitest,
  rustCargotest,
  goGotest,
  csharpVstest,
  dartTest,
  flutterTest,
  javaJunitMaven,
  javaJunitGradle,
  kotlinJunit,
  kotlinKotest,
]

export type Detected = { readonly target: string; readonly reason: string }

// Every target the project looks like. More than one is a question for the
// person: a guess here writes files.
export function detectTargets(project: ProjectView): ReadonlyArray<Detected> {
  return TARGETS.flatMap((target) => {
    const reason = target.detect(project)
    return reason === undefined ? [] : [{ target: target.id, reason }]
  })
}

export type InitOutcome =
  | { readonly ok: true; readonly plan: InitPlan; readonly reason: string }
  | { readonly ok: false; readonly error: string; readonly candidates: ReadonlyArray<Detected> }

// Plan the setup for `target`, or for the one target the project looks like.
export function planInit(
  project: ProjectView,
  checks: InitChecks,
  version: string,
  target?: string,
): InitOutcome {
  const detected = detectTargets(project)
  if (target !== undefined) {
    const chosen = TARGETS.find((candidate) => candidate.id === target)
    if (chosen === undefined) {
      const known = TARGETS.map((candidate) => candidate.id).join(', ')
      return {
        ok: false,
        error: `unknown target "${target}". Known: ${known}`,
        candidates: detected,
      }
    }
    return { ok: true, plan: chosen.plan(project, checks, version), reason: 'asked for' }
  }
  const [only, ...others] = detected
  if (only === undefined) {
    return {
      ok: false,
      error: 'this does not look like a project of any language Varar runs in; name a target',
      candidates: [],
    }
  }
  if (others.length > 0) {
    return {
      ok: false,
      error: 'more than one setup fits this project; name a target',
      candidates: detected,
    }
  }
  const chosen = TARGETS.find((candidate) => candidate.id === only.target) as InitTarget
  return { ok: true, plan: chosen.plan(project, checks, version), reason: only.reason }
}

// What happened, one line per step, then what to run. The same text for a
// person and for an agent.
export function describePlan(plan: InitPlan): string {
  const lines = plan.steps.map(describeStep)
  return [...lines, ...plan.commands.map((command) => `run: ${command}`), ''].join('\n')
}

function describeStep(step: InitStep): string {
  switch (step.kind) {
    case 'create':
      return `created ${step.path}`
    case 'update':
      return `updated ${step.path} (${step.what})`
    case 'skip':
      return `skipped ${step.path} (${step.why})`
    case 'manual':
      return `left ${step.path} alone (${step.why}). Add this yourself:\n${indent(step.snippet)}`
  }
}

function indent(text: string): string {
  return text
    .trimEnd()
    .split('\n')
    .map((line) => (line === '' ? '' : `    ${line}`))
    .join('\n')
}
