import { commonSteps, insertAfterSole } from '../shared.ts'
import type { InitChecks, InitPlan, InitStep, InitTarget, ProjectView } from '../types.ts'

const STEPS_PATH = 'src/varar/deep-thought.steps.ts'

const STEPS = `import { steps } from '@varar/varar'

const { sensor } = steps()

sensor('life, the universe and everything is {int}', () => 42)
`

const CONFIG_FILES = [
  'vitest.config.ts',
  'vitest.config.mts',
  'vitest.config.js',
  'vitest.config.mjs',
] as const

// Any of these in a config means Varar is already wired into it. Not only the
// package name: a monorepo may import the plugin by relative path.
const WIRED = ['@varar/vitest', 'vararPlugin', 'VararResultsReporter'] as const

const IMPORTS = `import vararPlugin from '@varar/vitest'
import { VararResultsReporter } from '@varar/vitest/reporter'
`

const VITEST_CONFIG = `${IMPORTS}import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Reads varar.config.json and drives vitest's include/exclude from its globs,
  // then transforms each oath into a test per example.
  plugins: [vararPlugin()],
  test: {
    // Records .varar/<oath>.json run results and the varar.lock drift
    // baseline. \`VARAR_UPDATE=1 vitest run\` accepts drift and re-records it.
    reporters: ['default', new VararResultsReporter()],
  },
})
`

const SNIPPET = `${IMPORTS}
// inside defineConfig({ … }):
  plugins: [vararPlugin()],
  test: {
    reporters: ['default', new VararResultsReporter()],
  },
`

// Deliberately narrow: one \`export default defineConfig({ … })\`, to which the
// plugin and the reporter are added. Any other shape gets the snippet.
function wire(source: string): string | null {
  const DEFINE = 'export default defineConfig({'
  if (insertAfterSole(source, DEFINE, '') === null) return null

  const withPlugin = source.includes('plugins: [')
    ? insertAfterSole(source, 'plugins: [', 'vararPlugin(), ')
    : insertAfterSole(source, DEFINE, '\n  plugins: [vararPlugin()],')
  if (withPlugin === null) return null

  const reporter = "reporters: ['default', new VararResultsReporter()]"
  const withReporter = withPlugin.includes('reporters: [')
    ? insertAfterSole(withPlugin, 'reporters: [', 'new VararResultsReporter(), ')
    : withPlugin.includes('test: {')
      ? insertAfterSole(withPlugin, 'test: {', `\n    ${reporter},`)
      : insertAfterSole(withPlugin, DEFINE, `\n  test: { ${reporter} },`)
  return withReporter === null ? null : IMPORTS + withReporter
}

function vitestConfig(project: ProjectView, checks: InitChecks): InitStep {
  const path = CONFIG_FILES.find((file) => project.paths.has(file))
  const source = path === undefined ? undefined : project.read(path)
  if (path === undefined || source === undefined) {
    return { kind: 'create', path: 'vitest.config.ts', content: VITEST_CONFIG }
  }
  if (WIRED.some((marker) => source.includes(marker))) {
    return { kind: 'skip', path, why: 'already configured' }
  }
  const wired = wire(source)
  if (wired !== null && checks.parsesAsTypeScript(wired)) {
    return { kind: 'update', path, content: wired, what: 'added the Varar plugin and reporter' }
  }
  return { kind: 'manual', path, why: 'not a shape init can edit safely', snippet: SNIPPET }
}

type PackageJson = Readonly<Record<string, unknown>>

function parsePackageJson(source: string): PackageJson | undefined {
  try {
    const parsed: unknown = JSON.parse(source)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as PackageJson)
      : undefined
  } catch {
    return undefined
  }
}

function dependencies(pkg: PackageJson, field: string): Readonly<Record<string, unknown>> {
  const value = pkg[field]
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

// The step file is an ES module, so the package must be one; and the three
// packages a run needs are added without repinning one the project chose.
function packageJson(project: ProjectView, version: string): InitStep {
  const path = 'package.json'
  const wanted: ReadonlyArray<readonly [string, string]> = [
    ['@varar/varar', `^${version}`],
    ['@varar/vitest', `^${version}`],
    ['vitest', '^5.0.0'],
  ]
  const source = project.read(path)
  const pkg = source === undefined ? {} : parsePackageJson(source)
  if (pkg === undefined) {
    return {
      kind: 'manual',
      path,
      why: 'not valid JSON',
      snippet: `"type": "module" and devDependencies: ${wanted.map(([name]) => name).join(', ')}`,
    }
  }
  const have = { ...dependencies(pkg, 'dependencies'), ...dependencies(pkg, 'devDependencies') }
  const missing = wanted.filter(([name]) => have[name] === undefined)
  const what = [
    ...(pkg.type === undefined ? ['"type": "module"'] : []),
    ...missing.map(([name, range]) => `${name}@${range}`),
  ]
  if (what.length === 0) return { kind: 'skip', path, why: 'already has what a run needs' }
  const dev = { ...dependencies(pkg, 'devDependencies'), ...Object.fromEntries(missing) }
  const next = {
    ...pkg,
    ...(pkg.type === undefined ? { type: 'module' } : {}),
    devDependencies: Object.fromEntries(
      Object.entries(dev).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
  }
  const content = `${JSON.stringify(next, null, 2)}\n`
  return source === undefined
    ? { kind: 'create', path, content }
    : { kind: 'update', path, content, what: `added ${what.join(', ')}` }
}

function installCommand(project: ProjectView): string {
  if (project.paths.has('pnpm-lock.yaml') || project.paths.has('pnpm-workspace.yaml')) {
    return 'pnpm install'
  }
  if (project.paths.has('yarn.lock')) return 'yarn install'
  return 'npm install'
}

function plan(project: ProjectView, checks: InitChecks, version: string): InitPlan {
  const pkg = packageJson(project, version)
  const source = project.read('package.json')
  const type = source === undefined ? undefined : parsePackageJson(source)?.type
  const install = installCommand(project)
  return {
    target: 'typescript-vitest',
    steps: [
      ...commonSteps(project, 'src/varar/**/*.steps.ts', STEPS_PATH, STEPS),
      vitestConfig(project, checks),
      pkg,
      // A `type` the project chose is its decision; flipping it would break
      // its other files. Say so, because the step file will not load.
      ...(type !== undefined && type !== 'module'
        ? [
            {
              kind: 'manual',
              path: 'package.json',
              why: `"type" is ${JSON.stringify(type)}, and the step file is an ES module`,
              snippet: '"type": "module"',
            } as const,
          ]
        : []),
    ],
    commands: [
      ...(pkg.kind === 'skip' ? [] : [install]),
      `${install.split(' ')[0] === 'npm' ? 'npx' : install.split(' ')[0]} vitest run`,
    ],
  }
}

export const typescriptVitest: InitTarget = {
  id: 'typescript-vitest',
  language: 'ts',
  detect: (project) => {
    const config = CONFIG_FILES.find((file) => project.paths.has(file))
    if (config !== undefined) return config
    const source = project.read('package.json')
    const pkg = source === undefined ? undefined : parsePackageJson(source)
    if (pkg === undefined) return undefined
    const deps = { ...dependencies(pkg, 'dependencies'), ...dependencies(pkg, 'devDependencies') }
    if (deps.vitest !== undefined) return 'vitest in package.json'
    return project.paths.has('tsconfig.json') ? 'tsconfig.json' : undefined
  },
  plan,
}
