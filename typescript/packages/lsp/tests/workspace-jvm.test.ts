import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { openWorkspace } from '../src/workspace.ts'

// On the JVM ports config.steps holds class names and package wildcards, not
// file globs. The workspace (the engine behind the editor, `varar rename` and
// `varar mcp`) must still find the step source files.

let dir: string

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'varar-jvm-')))
  write('varar/answer.md', '# Answer\n\nlife, the universe and everything is 42\n')
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

function write(path: string, content: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), content)
}

function config(steps: ReadonlyArray<string>): void {
  write(
    'varar.config.json',
    JSON.stringify({ docs: { include: ['varar/**/*.md'], exclude: [] }, steps }),
  )
}

const JAVA = `package varar;

public final class DeepThoughtSteps implements StepDefinitions<DeepThoughtSteps.Ctx> {
    @Override
    public void register(Steps<Ctx> s) {
        s.sensor("life, the universe and everything is {int}", (Ctx ctx, Integer answer) -> 42);
    }
}
`

const KOTLIN = `package varar

val deepThoughtSteps = steps {
    sensor("life, the universe and everything is {int}") { _: Int -> 42 }
}
`

test('a Java package wildcard finds the step classes directly in that package', async () => {
  config(['varar.*'])
  write('src/test/java/varar/DeepThoughtSteps.java', JAVA)
  write('src/test/java/varar/nested/OtherSteps.java', JAVA.replace('{int}', '{word}'))

  const steps = (await openWorkspace(dir)).steps()

  expect(steps).toEqual([
    {
      expression: 'life, the universe and everything is {int}',
      kind: 'sensor',
      file: join(dir, 'src/test/java/varar/DeepThoughtSteps.java'),
      line: 6,
      uses: 1,
    },
  ])
})

test('a Kotlin package wildcard finds the step files in that package', async () => {
  config(['varar.*'])
  write('src/test/kotlin/varar/deep-thought.steps.kt', KOTLIN)

  const steps = (await openWorkspace(dir)).steps()

  expect(steps.map((s) => [s.expression, s.file, s.uses])).toEqual([
    [
      'life, the universe and everything is {int}',
      join(dir, 'src/test/kotlin/varar/deep-thought.steps.kt'),
      1,
    ],
  ])
})

test('a fully-qualified class name finds that class alone, in a module one level down', async () => {
  config(['varar.DeepThoughtSteps'])
  write('app/src/test/java/varar/DeepThoughtSteps.java', JAVA)
  write('app/src/test/java/varar/OtherSteps.java', JAVA.replace('{int}', '{word}'))

  const steps = (await openWorkspace(dir)).steps()

  expect(steps.map((s) => s.file)).toEqual([
    join(dir, 'app/src/test/java/varar/DeepThoughtSteps.java'),
  ])
})
