// `init` as the MCP server and the language server offer it: plan the setup
// for a project directory, write it, and say what was done.
import { applyPlan, nodeChecks, projectAt } from './apply.ts'
import { type Detected, describePlan, planInit, TARGETS } from './index.ts'

export type InitRequest = {
  // One of `targets`. Omit to have the project's own files decide.
  readonly target?: string | undefined
  // Plan only: report what would be written, and write nothing.
  readonly dryRun?: boolean | undefined
}

export type InitResult =
  | {
      readonly ok: true
      readonly target: string
      // Why this target: asked for, or the evidence it was detected from.
      readonly reason: string
      readonly written: ReadonlyArray<string>
      // Edits init would not make. Each is in `report` with the text to add.
      readonly manual: ReadonlyArray<string>
      // What to run next: installing what was added, then the tests.
      readonly commands: ReadonlyArray<string>
      // Every step in words, for a person to read.
      readonly report: string
    }
  | {
      readonly ok: false
      readonly error: string
      // The targets this project looks like, when there is more than one.
      readonly candidates: ReadonlyArray<Detected>
      // Every target there is.
      readonly targets: ReadonlyArray<string>
    }

export function runInit(root: string, version: string, request: InitRequest = {}): InitResult {
  const outcome = planInit(projectAt(root), nodeChecks, version, request.target)
  if (!outcome.ok) {
    return { ...outcome, targets: TARGETS.map((target) => target.id) }
  }
  const { plan } = outcome
  if (request.dryRun !== true) applyPlan(root, plan)
  return {
    ok: true,
    target: plan.target,
    reason: outcome.reason,
    written: plan.steps.flatMap((s) =>
      s.kind === 'create' || s.kind === 'update' ? [s.path] : [],
    ),
    manual: plan.steps.flatMap((s) => (s.kind === 'manual' ? [s.path] : [])),
    commands: plan.commands,
    report: describePlan(plan),
  }
}
