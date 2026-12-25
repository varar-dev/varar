import { describe, expect, it } from 'vitest'
import { stepFileGlobs } from './step-globs.ts'

describe('stepFileGlobs', () => {
  it('keeps file globs as they are', () => {
    const globs = ['src/varar/**/*.steps.ts', 'tests/varar/*.steps.py', 'steps.ts', '*.steps.go']
    expect(stepFileGlobs(globs)).toEqual(globs)
  })

  it("reads a JVM package wildcard as the package's own source files, Java and Kotlin", () => {
    expect(stepFileGlobs(['com.example.varar.*'])).toEqual([
      '{,*/}src/*/{java,kotlin}/com/example/varar/*.java',
      '{,*/}src/*/{java,kotlin}/com/example/varar/*.kt',
    ])
  })

  it('reads a fully-qualified JVM class name as the file declaring it', () => {
    expect(stepFileGlobs(['varar.DeepThoughtSteps'])).toEqual([
      '{,*/}src/*/{java,kotlin}/varar/DeepThoughtSteps.java',
      '{,*/}src/*/{java,kotlin}/varar/DeepThoughtSteps.kt',
    ])
  })
})
