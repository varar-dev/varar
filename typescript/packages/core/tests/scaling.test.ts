import { expect, test } from 'vitest'
import { parse } from '../src/parse.ts'
import { plan } from '../src/plan.ts'
import { emptyWorkspace } from '../src/reference.ts'
import { addStep, createRegistry, type Registry } from '../src/registry.ts'

// Parsing and planning an oath must cost time proportional to its length.
// Taking each span by walking the source from its first character made both
// quadratic, and nothing noticed until a 107-oath suite spent four minutes
// loading (varar-dev/varar#130).
//
// The check never reads a number of milliseconds. It gives the same amount of
// text to both sides — one long oath, and the same number of lines as many
// short ones — and compares the CPU time each takes. Linear work costs the two
// about the same; quadratic work costs the long oath COPIES times more. Both
// sides run for about as long and allocate about as much, and they are measured
// in turns, so a busy machine, the garbage collector and the scheduler weigh on
// both alike; CPU time leaves out the time spent waiting for a core. The bound
// sits between 1× and COPIES× with a factor of three or more to spare on either
// side.
const SHORT = 250
const COPIES = 16
const BOUND = 5
const ROUNDS = 5
// Waiting for a core is not what is measured, but it is what a test timeout
// counts: on a saturated machine these few dozen milliseconds of CPU have
// taken many seconds to be granted.
const TIMEOUT_MS = 120_000

function oath(lines: number): string {
  const out: string[] = ['# Rules', '']
  for (let i = 0; i < lines; i++) {
    if (i % 20 === 0) out.push('', `## Rule ${i}`, '')
    if (i % 4 === 3) {
      out.push('', '| role | page | ok |', '|---|---|---|', `| r${i} | p${i} | yes |`, '')
    } else {
      out.push(`- A user with role r${i} opens the page p${i}. Then the title is visible.`)
    }
  }
  return `${out.join('\n')}\n`
}

function registry(): Registry {
  return ['a user with role {word} opens the page {word}', 'the title is visible'].reduce(
    (r, expression, i) =>
      addStep(r, {
        expression,
        expressionSourceFile: 'steps.ts',
        expressionSourceLine: i + 1,
        handler: () => {},
      }),
    createRegistry(),
  )
}

function cpuMs(work: () => void): number {
  const start = process.cpuUsage()
  work()
  const used = process.cpuUsage(start)
  return (used.user + used.system) / 1000
}

test(
  'parsing and planning an oath is linear in its length',
  () => {
    const steps = registry()
    const short = oath(SHORT)
    const long = oath(SHORT * COPIES)
    const run = (source: string): void => {
      const planned = plan(parse('rules.md', source), steps, emptyWorkspace())
      // Guard the test itself: the oath must be matching steps, not skipping them.
      expect(planned.examples.length).toBeGreaterThan(0)
    }
    const manyShort = (): void => {
      for (let i = 0; i < COPIES; i++) run(short)
    }
    const oneLong = (): void => run(long)

    // Warm up the JIT on both before measuring either.
    manyShort()
    oneLong()
    let shortMs = Number.POSITIVE_INFINITY
    let longMs = Number.POSITIVE_INFINITY
    for (let round = 0; round < ROUNDS; round++) {
      shortMs = Math.min(shortMs, cpuMs(manyShort))
      longMs = Math.min(longMs, cpuMs(oneLong))
    }
    expect(
      longMs / shortMs,
      `${COPIES} oaths of ${SHORT} lines: ${shortMs}ms CPU; one of ${SHORT * COPIES}: ${longMs}ms CPU`,
    ).toBeLessThan(BOUND)
  },
  TIMEOUT_MS,
)
