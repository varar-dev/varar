import { commonSteps, createIfAbsent } from '../shared.ts'
import type { InitPlan, InitTarget, ProjectView } from '../types.ts'
import { bundleAdd, detectRuby, STEPS } from './ruby-shared.ts'

// RSpec only finds examples in a *_spec.rb file, so the oaths need one that
// generates them. Its default pattern (spec/**/*_spec.rb) picks this up.
const BRIDGE = `# frozen_string_literal: true

# Turn every Markdown spec matched by varar.config.json into RSpec examples —
# one \`it\` per Markdown example, discovered when this file loads.
require 'varar/rspec'

# varar.config.json lives at the project root (the parent of spec/).
Varar::RSpec.generate(root: File.expand_path('..', __dir__))
`

function plan(project: ProjectView, version: string): InitPlan {
  return {
    target: 'ruby-rspec',
    steps: [
      ...commonSteps(
        project,
        'spec/varar/**/*.steps.rb',
        'spec/varar/deep_thought.steps.rb',
        STEPS,
      ),
      createIfAbsent(project, 'spec/varar_spec.rb', BRIDGE),
    ],
    // varar-rspec brings rspec-core, which holds the `rspec` command.
    commands: [...bundleAdd(project, [{ name: 'varar-rspec', version }]), 'bundle exec rspec'],
  }
}

export const rubyRspec: InitTarget = {
  id: 'ruby-rspec',
  language: 'ruby',
  detect: (project) => detectRuby(project, 'rspec'),
  plan: (project, _checks, version) => plan(project, version),
}
