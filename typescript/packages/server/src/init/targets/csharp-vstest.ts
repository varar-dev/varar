import { commonSteps } from '../shared.ts'
import type { InitPlan, InitStep, InitTarget, ProjectView } from '../types.ts'

const STEPS_GLOB = 'steps/*.steps.cs'
const STEPS_PATH = 'steps/deep-thought.steps.cs'

const STEPS = `using Varar;
using Varar.Core;

namespace Varar.Example;

public static class DeepThoughtSteps
{
    public static void Register(Steps s)
    {
        s.Sensor("life, the universe and everything is {int}", (state, answer) => Value.Of(42));
    }
}
`

// The adapter is a VSTest adapter: referencing it is the whole integration.
// It brings the author API (the Varar package) with it.
const ADAPTER = 'Varar.TestAdapter'
// What makes a project one that `dotnet test` runs.
const TEST_SDK = 'Microsoft.NET.Test.Sdk'

// Only for a directory with no project file at all. The name is not the
// directory's, which planning cannot see; and not "Varar", whose assembly
// would collide with the package's own Varar.dll.
const NEW_PROJECT = 'Oaths.csproj'

// The packages are left out: `dotnet add package` adds them, at versions it
// resolves, the same way it does for a project that was already there.
const PROJECT = `<Project Sdk="Microsoft.NET.Sdk">

  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
    <IsPackable>false</IsPackable>
  </PropertyGroup>

</Project>
`

function projectFiles(project: ProjectView): ReadonlyArray<string> {
  return [...project.paths].filter((path) => path.endsWith('.csproj')).sort()
}

function addCommands(source: string, version: string, file: string): ReadonlyArray<string> {
  const to = file === '' ? '' : `${file} `
  return [
    ...(source.includes(TEST_SDK) ? [] : [`dotnet add ${to}package ${TEST_SDK}`]),
    ...(source.includes(ADAPTER)
      ? []
      : [`dotnet add ${to}package ${ADAPTER} --version ${version}`]),
  ]
}

// An executable has its own entry point, and the test SDK generates one too.
// Web, worker and desktop SDKs build executables whatever OutputType says.
function buildsAnExecutable(source: string): boolean {
  return (
    /<OutputType>\s*(?:Win)?Exe\s*<\/OutputType>/i.test(source) ||
    !/<Project\s+Sdk="Microsoft\.NET\.Sdk"/.test(source)
  )
}

type Wiring = {
  readonly steps: ReadonlyArray<InitStep>
  readonly commands: ReadonlyArray<string>
  // Set when the project to test is not the one in the directory init ran in.
  readonly test?: string
}

// The step files sit in steps/ at the root, beside varar.config.json. Only a
// project file at the root compiles them in without being told to.
function wire(project: ProjectView, version: string): Wiring {
  const files = projectFiles(project)
  const [first] = files
  if (first === undefined) {
    return {
      steps: [{ kind: 'create', path: NEW_PROJECT, content: PROJECT }],
      commands: addCommands(PROJECT, version, ''),
    }
  }
  const atRoot = files.filter((path) => !path.includes('/'))
  const [only] = atRoot
  if (only !== undefined && atRoot.length === 1) {
    const source = project.read(only) ?? ''
    if (source.includes(ADAPTER)) {
      return {
        steps: [{ kind: 'skip', path: only, why: `already references ${ADAPTER}` }],
        commands: addCommands(source, version, ''),
      }
    }
    if (!source.includes(TEST_SDK) && buildsAnExecutable(source)) {
      return {
        steps: [
          {
            kind: 'manual',
            path: only,
            why: 'it does not look like a class library, and oaths run in a test project',
            snippet: [
              '# in a test project (a class library) that holds steps/:',
              ...addCommands('', version, ''),
            ].join('\n'),
          },
        ],
        commands: [],
      }
    }
    return { steps: [], commands: addCommands(source, version, '') }
  }
  if (files.length === 1) {
    const source = project.read(first) ?? ''
    const up = '../'.repeat(first.split('/').length - 1)
    const include = `<Compile Include="${up}steps/**/*.cs" />`
    if (source.includes(ADAPTER) && source.includes(include)) {
      return {
        steps: [{ kind: 'skip', path: first, why: `already references ${ADAPTER}` }],
        commands: [],
      }
    }
    return {
      steps: [
        {
          kind: 'manual',
          path: first,
          why: 'it is not at the root, so it does not compile steps/',
          snippet: [
            '<ItemGroup>',
            `  ${include}`,
            '</ItemGroup>',
            '',
            ...addCommands(source, version, first),
          ].join('\n'),
        },
      ],
      commands: [],
      test: `dotnet test ${first}`,
    }
  }
  return {
    steps: [
      {
        kind: 'manual',
        path: first,
        why: `there are ${files.length} project files, and init cannot tell which one runs the oaths`,
        snippet: [
          '# in the test project, which must compile steps/:',
          ...addCommands('', version, ''),
        ].join('\n'),
      },
    ],
    commands: [],
  }
}

function plan(project: ProjectView, version: string): InitPlan {
  const wiring = wire(project, version)
  return {
    target: 'csharp-vstest',
    steps: [...commonSteps(project, STEPS_GLOB, STEPS_PATH, STEPS), ...wiring.steps],
    commands: [...wiring.commands, wiring.test ?? 'dotnet test'],
  }
}

export const csharpVstest: InitTarget = {
  id: 'csharp-vstest',
  language: 'csharp',
  // A .csproj and nothing else: a solution may hold only F# or VB projects,
  // and the step file is C#.
  detect: (project) => projectFiles(project)[0],
  plan: (project, _checks, version) => plan(project, version),
}
