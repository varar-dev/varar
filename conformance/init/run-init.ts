// Runs `init` on a directory, for conformance/init/smoke.sh. Not shipped: the
// planner is reached by people through the MCP server and the editor.
//
//   node conformance/init/run-init.ts <project dir> <target>
import {
  applyPlan,
  nodeChecks,
  projectAt,
} from '../../typescript/packages/server/src/init/apply.ts'
import { describePlan, planInit } from '../../typescript/packages/server/src/init/index.ts'

const [root, target] = process.argv.slice(2)
if (root === undefined || target === undefined) {
  process.stderr.write('usage: run-init.ts <project dir> <target>\n')
  process.exit(2)
}
// The samples resolve Varar from this repository, so the version init would
// pin is never installed here.
const outcome = planInit(projectAt(root), nodeChecks, '0.0.0', target)
if (!outcome.ok) {
  process.stderr.write(`${outcome.error}\n`)
  process.exit(1)
}
applyPlan(root, outcome.plan)
process.stdout.write(describePlan(outcome.plan))
// A step init could not take means the project is not set up.
if (outcome.plan.steps.some((step) => step.kind === 'manual')) process.exit(1)
