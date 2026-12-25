// What the two Ruby targets share: the first steps file, reading the bundle's
// declared gems, and telling RSpec from Minitest.
import type { ProjectView } from '../types.ts'

export const STEPS = `# frozen_string_literal: true

require 'varar'

steps do
  sensor('life, the universe and everything is {int}') { 42 }
end
`

// The names rake looks for, in its order.
export const RAKEFILES = ['rakefile', 'Rakefile', 'rakefile.rb', 'Rakefile.rb'] as const

// Bundler reads either name.
const GEMFILES = ['Gemfile', 'gems.rb'] as const

function gemfile(project: ProjectView): string | undefined {
  return GEMFILES.find((file) => project.paths.has(file))
}

function sorted(project: ProjectView): ReadonlyArray<string> {
  return [...project.paths].sort()
}

function gemspecs(project: ProjectView): ReadonlyArray<string> {
  return sorted(project).filter((path) => !path.includes('/') && path.endsWith('.gemspec'))
}

// The file that makes this a Ruby project, if there is one.
function manifest(project: ProjectView): string | undefined {
  return gemfile(project) ?? gemspecs(project)[0]
}

// The gems the project itself asks for: `gem '…'` lines of the Gemfile and the
// dependencies of a gemspec. Not Gemfile.lock: it also lists what other gems
// pull in (Rails brings minitest along), which says nothing about the project.
function declaredGems(project: ProjectView): ReadonlySet<string> {
  const names = new Set<string>()
  const collect = (path: string, pattern: RegExp): void => {
    for (const match of (project.read(path) ?? '').matchAll(pattern)) {
      if (match[1] !== undefined) names.add(match[1])
    }
  }
  for (const file of GEMFILES) collect(file, /^[ \t]*gem[ \t]*\(?[ \t]*['"]([^'"]+)['"]/gm)
  for (const file of gemspecs(project)) {
    collect(file, /\.add_(?:development_|runtime_)?dependency[ \t]*\(?[ \t]*['"]([^'"]+)['"]/g)
  }
  return names
}

function declared(project: ProjectView, adapter: string, family: RegExp): string | undefined {
  const gem = [...declaredGems(project)]
    .sort()
    .find((name) => name === adapter || family.test(name))
  return gem === undefined ? undefined : `the ${gem} gem`
}

function rspecEvidence(project: ProjectView): string | undefined {
  if (project.paths.has('.rspec')) return '.rspec'
  if (project.paths.has('spec/spec_helper.rb')) return 'spec/spec_helper.rb'
  return (
    sorted(project).find((path) => /^spec\/(.+\/)?[^/]+_spec\.rb$/.test(path)) ??
    declared(project, 'varar-rspec', /^rspec(-|$)/)
  )
}

function minitestEvidence(project: ProjectView): string | undefined {
  if (project.paths.has('test/test_helper.rb')) return 'test/test_helper.rb'
  return (
    sorted(project).find((path) => /^test\/(.+\/)?([^/]+_test|test_[^/]+)\.rb$/.test(path)) ??
    declared(project, 'varar-minitest', /^minitest(-|$)/) ??
    // A Rakefile with a test task is how Minitest projects run; RSpec ones
    // have a spec task.
    RAKEFILES.find((file) => project.read(file)?.includes('Rake::TestTask'))
  )
}

// Why the project looks like this framework's. A Ruby project that shows no
// test framework at all fits both, and the person is asked which.
export function detectRuby(
  project: ProjectView,
  framework: 'rspec' | 'minitest',
): string | undefined {
  const rspec = rspecEvidence(project)
  const minitest = minitestEvidence(project)
  const mine = framework === 'rspec' ? rspec : minitest
  if (mine !== undefined) return mine
  return rspec === undefined && minitest === undefined ? manifest(project) : undefined
}

// The commands that add the gems the bundle lacks. The Gemfile is Bundler's
// to edit: `bundle add` writes the line and installs. With no Gemfile there
// is nothing to add to, so one is made first.
export function bundleAdd(
  project: ProjectView,
  gems: ReadonlyArray<{ readonly name: string; readonly version?: string }>,
): ReadonlyArray<string> {
  const have = declaredGems(project)
  const missing = gems.filter((gem) => !have.has(gem.name))
  if (missing.length === 0) return []
  return [
    ...(gemfile(project) === undefined ? ['bundle init'] : []),
    ...missing.map((gem) =>
      gem.version === undefined
        ? `bundle add ${gem.name}`
        : `bundle add ${gem.name} --version "~> ${gem.version}"`,
    ),
  ]
}
