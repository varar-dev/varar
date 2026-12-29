import { expect, test } from 'vitest'
import {
  type Drift,
  deriveOathBaseline,
  detectDrift,
  driftDiagnostics,
  LOCK_HEADER,
  type LockFile,
  liveExamples,
  newExampleNotice,
  newExamples,
  parseLockFile,
  pruneBaselines,
  pruneLockFile,
  reconcileDrift,
  stringifyLockFile,
} from '../src/drift.ts'
import { parse } from '../src/parse.ts'
import { plan } from '../src/plan.ts'
import type { BaselineStore } from '../src/ports.ts'
import { buildWorkspace, emptyWorkspace } from '../src/reference.ts'
import { addStep, createRegistry, type Registry } from '../src/registry.ts'

// A minimal in-memory BaselineStore, like the browser's.
function memoryStore(initial: string | null = null): BaselineStore & { contents: string | null } {
  const store = {
    contents: initial,
    read() {
      return store.contents
    },
    write(contents: string) {
      store.contents = contents
    },
  }
  return store
}

// Drift carries a full paragraph span; pin only the stable name+line in most
// assertions.
function bare(drifts: ReadonlyArray<Drift>): ReadonlyArray<{ name: string; line: number }> {
  return drifts.map((d) => ({ name: d.name, line: d.line }))
}

// Registry with a single withdraw step; pass `false` for an empty registry
// (the step was renamed/deleted).
function reg(withStep = true): Registry {
  let r = createRegistry()
  if (withStep) {
    r = addStep(r, {
      expression: 'I withdraw {int}',
      expressionSourceFile: 'steps.ts',
      expressionSourceLine: 1,
      kind: 'stimulus',
      handler: () => {},
    })
  }
  return r
}

function romanReg(withStep = true): Registry {
  let r = createRegistry()
  if (withStep) {
    r = addStep(r, {
      expression: 'a decimal and a roman number',
      expressionSourceFile: 'steps.ts',
      expressionSourceLine: 1,
      kind: 'sensor',
      handler: () => {},
    })
  }
  return r
}

test('liveExamples records one entry per example-producing paragraph', () => {
  const source = 'I withdraw 40.'
  const doc = parse('w.md', source)
  const examples = liveExamples(doc, plan(doc, reg(), emptyWorkspace()))
  expect(examples).toEqual(['I withdraw 40'])
})

test('a never-matched paragraph is not recorded as a live example', () => {
  const source = 'Just some prose.'
  const doc = parse('w.md', source)
  expect(liveExamples(doc, plan(doc, reg(), emptyWorkspace()))).toEqual([])
})

test('deriveOathBaseline records the live paragraph texts, and nothing else', () => {
  const source = 'I withdraw 40.'
  const doc = parse('w.md', source)
  const baseline = deriveOathBaseline(doc, plan(doc, reg(), emptyWorkspace()))
  expect(baseline).toEqual({ paragraphs: ['I withdraw 40'] })
})

test('no baseline (first run) means no drift', () => {
  const source = 'I withdraw 40.'
  const doc = parse('w.md', source)
  expect(detectDrift(undefined, doc, plan(doc, reg(), emptyWorkspace()))).toEqual([])
})

test('an unchanged oath run against unchanged steps has no drift', () => {
  const source = 'I withdraw 40.'
  const doc = parse('w.md', source)
  const baseline = deriveOathBaseline(doc, plan(doc, reg(), emptyWorkspace()))
  expect(detectDrift(baseline, doc, plan(doc, reg(), emptyWorkspace()))).toEqual([])
})

test('a renamed/deleted step definition drifts (Markdown unchanged, matched by name)', () => {
  const source = 'I withdraw 40.'
  const doc = parse('w.md', source)
  const baseline = deriveOathBaseline(doc, plan(doc, reg(true), emptyWorkspace()))
  // Same source, but the step is gone now.
  const drift = detectDrift(baseline, doc, plan(doc, reg(false), emptyWorkspace()))
  expect(bare(drift)).toEqual([{ name: 'I withdraw 40', line: 1 }])
})

test('an in-place typo drifts (text changed, matched by line)', () => {
  const before = 'I withdraw 40.'
  const beforeDoc = parse('w.md', before)
  const baseline = deriveOathBaseline(beforeDoc, plan(beforeDoc, reg(), emptyWorkspace()))
  // Typo on the same line: no longer matches "I withdraw {int}".
  const after = 'I withdrraw 40.'
  const afterDoc = parse('w.md', after)
  const drift = detectDrift(baseline, afterDoc, plan(afterDoc, reg(), emptyWorkspace()))
  // Reports the baseline's name; anchors at the current (same) line.
  expect(bare(drift)).toEqual([{ name: 'I withdraw 40', line: 1 }])
})

test('a deleted paragraph is not drift', () => {
  const before = 'I withdraw 40.'
  const beforeDoc = parse('w.md', before)
  const baseline = deriveOathBaseline(beforeDoc, plan(beforeDoc, reg(), emptyWorkspace()))
  // The paragraph is gone entirely.
  const afterDoc = parse('w.md', '')
  expect(detectDrift(baseline, afterDoc, plan(afterDoc, reg(), emptyWorkspace()))).toEqual([])
})

test('a newly added prose paragraph is not drift', () => {
  const before = 'I withdraw 40.'
  const beforeDoc = parse('w.md', before)
  const baseline = deriveOathBaseline(beforeDoc, plan(beforeDoc, reg(), emptyWorkspace()))
  // Same example still matches; a fresh prose paragraph is added below it.
  const after = 'I withdraw 40.\n\nSome new narration.'
  const afterDoc = parse('w.md', after)
  expect(detectDrift(baseline, afterDoc, plan(afterDoc, reg(), emptyWorkspace()))).toEqual([])
})

test('moving an example (unchanged text) never drifts, wherever it lands', () => {
  const before = 'I withdraw 40.\n\nI withdraw 10.'
  const beforeDoc = parse('w.md', before)
  const baseline = deriveOathBaseline(beforeDoc, plan(beforeDoc, reg(), emptyWorkspace()))
  // Same two examples, order swapped.
  const after = 'I withdraw 10.\n\nI withdraw 40.'
  const afterDoc = parse('w.md', after)
  expect(detectDrift(baseline, afterDoc, plan(afterDoc, reg(), emptyWorkspace()))).toEqual([])
})

test('moving AND rewording an example that still matches does not drift', () => {
  const before = 'I withdraw 40.\n\nI withdraw 10.'
  const beforeDoc = parse('w.md', before)
  const baseline = deriveOathBaseline(beforeDoc, plan(beforeDoc, reg(), emptyWorkspace()))
  // Second example reworded (10 → 11, still matches {int}) and moved to the top.
  const after = 'I withdraw 11.\n\nI withdraw 40.'
  const afterDoc = parse('w.md', after)
  expect(detectDrift(baseline, afterDoc, plan(afterDoc, reg(), emptyWorkspace()))).toEqual([])
})

test('move + reword + prose landing on the old line does not false-positive', () => {
  // The exact case a raw line-number fallback got wrong: the example moves and
  // is reworded (still matches), and unrelated prose now sits at its old line.
  const before = 'I withdraw 40.'
  const beforeDoc = parse('w.md', before)
  const baseline = deriveOathBaseline(beforeDoc, plan(beforeDoc, reg(), emptyWorkspace()))
  const after = 'Just some notes.\n\nI withdraw 41.'
  const afterDoc = parse('w.md', after)
  expect(detectDrift(baseline, afterDoc, plan(afterDoc, reg(), emptyWorkspace()))).toEqual([])
})

test('a paragraph rewritten past recognition is a remove+add, not drift', () => {
  const before = 'I withdraw 40.'
  const beforeDoc = parse('w.md', before)
  const baseline = deriveOathBaseline(beforeDoc, plan(beforeDoc, reg(), emptyWorkspace()))
  // Wholly different prose (no word overlap) → below the similarity threshold.
  const after = 'The branch closed years ago.'
  const afterDoc = parse('w.md', after)
  expect(detectDrift(baseline, afterDoc, plan(afterDoc, reg(), emptyWorkspace()))).toEqual([])
})

test('a header-bound table records its binding paragraph once', () => {
  const source =
    'Each row gives a decimal and a roman number:\n\n| decimal | roman |\n| ------: | :---- |\n| 3 | III |\n| 9 | IX |\n'
  const doc = parse('r.md', source)
  const examples = liveExamples(doc, plan(doc, romanReg(), emptyWorkspace()))
  // Two rows run, but the baseline records the single binding paragraph.
  expect(examples).toEqual(['Each row gives a decimal and a roman number:'])
})

test('a header-bound binding paragraph that stops matching drifts', () => {
  const source =
    'Each row gives a decimal and a roman number:\n\n| decimal | roman |\n| ------: | :---- |\n| 3 | III |\n| 9 | IX |\n'
  const doc = parse('r.md', source)
  const baseline = deriveOathBaseline(doc, plan(doc, romanReg(true), emptyWorkspace()))
  const drift = detectDrift(baseline, doc, plan(doc, romanReg(false), emptyWorkspace()))
  expect(bare(drift)).toEqual([{ name: 'Each row gives a decimal and a roman number:', line: 1 }])
})

test('a drift carries the drifted paragraph span', () => {
  const source = 'Some prose first.\n\nI withdraw 40.'
  const doc = parse('w.md', source)
  const baseline = deriveOathBaseline(doc, plan(doc, reg(true), emptyWorkspace()))
  const [drift] = detectDrift(baseline, doc, plan(doc, reg(false), emptyWorkspace()))
  if (!drift) throw new Error('expected a drift')
  // The example is on line 3; the span covers that paragraph, not line 1's prose.
  expect(drift.line).toBe(3)
  expect(drift.span.startLine).toBe(3)
  expect(source.slice(drift.span.startOffset, drift.span.endOffset)).toBe('I withdraw 40.')
})

test('driftDiagnostics projects drift onto error-severity diagnostics', () => {
  const source = 'I withdraw 40.'
  const doc = parse('w.md', source)
  const baseline = deriveOathBaseline(doc, plan(doc, reg(true), emptyWorkspace()))
  const drifts = detectDrift(baseline, doc, plan(doc, reg(false), emptyWorkspace()))
  const diags = driftDiagnostics(drifts)
  expect(diags).toHaveLength(1)
  expect(diags[0]?.severity).toBe('error')
  expect(diags[0]?.code).toBe('drift')
  expect(diags[0]?.message).toContain('I withdraw 40')
  expect(diags[0]?.span.startLine).toBe(1)
})

test('reconcileDrift records a baseline on the first run and reports no drift', async () => {
  const source = 'I withdraw 40.'
  const doc = parse('w.md', source)
  const store = memoryStore()
  const drifts = await reconcileDrift({
    store,
    oathPath: 'w.md',
    doc,
    plan: plan(doc, reg(), emptyWorkspace()),
  })
  expect(drifts).toEqual([])
  const lock = parseLockFile(store.contents ?? '')
  expect(lock?.oaths['w.md']?.paragraphs).toEqual(['I withdraw 40'])
})

test('reconcileDrift reports drift and preserves the baseline (stays red)', async () => {
  const source = 'I withdraw 40.'
  const doc = parse('w.md', source)
  const store = memoryStore()
  await reconcileDrift({
    store,
    oathPath: 'w.md',
    doc,
    plan: plan(doc, reg(true), emptyWorkspace()),
  })
  const before = store.contents
  // The step is gone now — same source no longer matches.
  const drifts = await reconcileDrift({
    store,
    oathPath: 'w.md',
    doc,
    plan: plan(doc, reg(false), emptyWorkspace()),
  })
  expect(bare(drifts)).toEqual([{ name: 'I withdraw 40', line: 1 }])
  expect(store.contents).toBe(before) // baseline untouched while drift is unacknowledged
})

test('reconcileDrift in update mode accepts drift and re-records the baseline', async () => {
  const source = 'I withdraw 40.'
  const doc = parse('w.md', source)
  const store = memoryStore()
  await reconcileDrift({
    store,
    oathPath: 'w.md',
    doc,
    plan: plan(doc, reg(true), emptyWorkspace()),
  })
  // Accept: the paragraph is now intentionally prose.
  const drifts = await reconcileDrift({
    store,
    oathPath: 'w.md',
    doc,
    plan: plan(doc, reg(false), emptyWorkspace()),
    update: true,
  })
  expect(drifts).toEqual([])
  // Baseline no longer lists the accepted example.
  expect(parseLockFile(store.contents ?? '')?.oaths['w.md']?.paragraphs).toEqual([])
})

test('parseLockFile round-trips a valid lock', () => {
  const lock: LockFile = {
    version: 3,
    oaths: {
      'library.md': { paragraphs: ['I check out', 'I return it', 'I check out'] },
      'consumed.md': { paragraphs: [] },
    },
  }
  expect(parseLockFile(stringifyLockFile(lock))).toEqual(lock)
})

test('stringifyLockFile writes one paragraph per line, paths sorted, a bare path for none', () => {
  const lock: LockFile = {
    version: 3,
    oaths: {
      'zebra.md': { paragraphs: ['I stripe', 'I gallop'] },
      'alpha.md': { paragraphs: [] },
    },
  }
  expect(stringifyLockFile(lock)).toBe(
    `${LOCK_HEADER}\nalpha.md\nzebra.md\tI stripe\nzebra.md\tI gallop\n`,
  )
})

test('parseLockFile ignores blank and comment lines, and CRLF line endings', () => {
  const text = `${LOCK_HEADER}\r\n\r\n# a note\r\nw.md\tI withdraw 40\r\n`
  expect(parseLockFile(text)).toEqual({
    version: 3,
    oaths: { 'w.md': { paragraphs: ['I withdraw 40'] } },
  })
})

test('parseLockFile rejects malformed input', () => {
  expect(parseLockFile('not a lock')).toBeNull()
  expect(parseLockFile('w.md\tI withdraw 40\n')).toBeNull() // no header
  expect(parseLockFile(`${LOCK_HEADER}\n\tI withdraw 40\n`)).toBeNull() // no path
  expect(parseLockFile('{}')).toBeNull() // JSON, but not a version 2 lock
  expect(parseLockFile('{"version":1,"specs":{}}')).toBeNull() // old version-1 format
})

// ADR 0017: a version 2 varar.lock.json still reads while a project migrates.
// Only the names survive; sourceHash was never read and line only broke ties.
test('parseLockFile reads a version 2 varar.lock.json as paragraph texts', () => {
  const legacy = JSON.stringify({
    version: 2,
    oaths: {
      'w.md': {
        sourceHash: 'fnv1a:1a2b3c4d',
        examples: [
          { name: 'I withdraw 40', line: 1 },
          { name: 'I withdraw 10', line: 3 },
        ],
      },
    },
  })
  expect(parseLockFile(legacy)).toEqual({
    version: 3,
    oaths: { 'w.md': { paragraphs: ['I withdraw 40', 'I withdraw 10'] } },
  })
})

// Without `line`, repeated paragraphs pair up by occurrence: the k-th repeat in
// the lock is the k-th equally similar paragraph in the document, so each one
// drifts at its own place instead of all of them at the first copy.
test('repeated paragraphs that stop matching each drift at their own occurrence', () => {
  const source = 'I withdraw 40.\n\n---\n\nI withdraw 40.\n\n---\n\nI withdraw 40.'
  const doc = parse('w.md', source)
  const baseline = deriveOathBaseline(doc, plan(doc, reg(true), emptyWorkspace()))
  expect(baseline.paragraphs).toEqual(['I withdraw 40', 'I withdraw 40', 'I withdraw 40'])
  const drift = detectDrift(baseline, doc, plan(doc, reg(false), emptyWorkspace()))
  expect(bare(drift)).toEqual([
    { name: 'I withdraw 40', line: 1 },
    { name: 'I withdraw 40', line: 5 },
    { name: 'I withdraw 40', line: 9 },
  ])
})

test('a lock listing a paragraph more often than the document has it reuses the last copy', () => {
  const source = 'I withdraw 40.'
  const doc = parse('w.md', source)
  const baseline = { paragraphs: ['I withdraw 40', 'I withdraw 40'] }
  const drift = detectDrift(baseline, doc, plan(doc, reg(false), emptyWorkspace()))
  expect(bare(drift)).toEqual([
    { name: 'I withdraw 40', line: 1 },
    { name: 'I withdraw 40', line: 1 },
  ])
})

// ---- Merged examples keep per-paragraph drift granularity (ADR 0012) -------

function depositWithdrawReg(withDeposit = true): Registry {
  let r = createRegistry()
  if (withDeposit) {
    r = addStep(r, {
      expression: 'I deposit {int}',
      expressionSourceFile: 'steps.ts',
      expressionSourceLine: 1,
      kind: 'stimulus',
      handler: () => {},
    })
  }
  r = addStep(r, {
    expression: 'I withdraw {int}',
    expressionSourceFile: 'steps.ts',
    expressionSourceLine: 2,
    kind: 'stimulus',
    handler: () => {},
  })
  return r
}

test('two list items that merge into one example are each recorded as a live baseline entry', () => {
  const source = '- I deposit 100.\n- I withdraw 40.'
  const doc = parse('w.md', source)
  const plan1 = plan(doc, depositWithdrawReg(), emptyWorkspace())
  // One planned example (the two items merged), but two live entries.
  expect(plan1.examples).toHaveLength(1)
  expect(liveExamples(doc, plan1)).toEqual(['I deposit 100', 'I withdraw 40'])
})

// ADR 0022: the baseline lists paragraphs, not examples, so it is the same
// whether two paragraphs are one example or two.
test('two paragraphs that are two examples leave the same baseline as when they were one', () => {
  const source = 'I deposit 100.\n\nI withdraw 40.'
  const doc = parse('w.md', source)
  const plan1 = plan(doc, depositWithdrawReg(), emptyWorkspace())
  expect(plan1.examples).toHaveLength(2)
  expect(liveExamples(doc, plan1)).toEqual(['I deposit 100', 'I withdraw 40'])
  const merged = { paragraphs: ['I deposit 100', 'I withdraw 40'] }
  expect(detectDrift(merged, doc, plan1)).toEqual([])
  expect(newExamples(merged, doc, plan1)).toEqual([])
})

test('deleting one step def of a merged example drifts only the now-prose paragraph', () => {
  const source = 'I deposit 100.\n\nI withdraw 40.'
  const doc = parse('w.md', source)
  const baseline = deriveOathBaseline(doc, plan(doc, depositWithdrawReg(true), emptyWorkspace()))
  // The deposit step is gone: its paragraph becomes prose, splitting the
  // example. The withdraw paragraph is still live; the deposit one drifts.
  const drift = detectDrift(baseline, doc, plan(doc, depositWithdrawReg(false), emptyWorkspace()))
  expect(bare(drift)).toEqual([{ name: 'I deposit 100', line: 1 }])
})

// A lock carrying two oaths, one of which the docs globs no longer match — the
// state a deleted or moved .md leaves behind (#70).
function lockWithStalePath(): string {
  const source = 'I withdraw 40.'
  const doc = parse('w.md', source)
  const baseline = deriveOathBaseline(doc, plan(doc, depositWithdrawReg(), emptyWorkspace()))
  return stringifyLockFile({
    version: 3,
    oaths: { 'varar/w.md': baseline, 'w.md': baseline },
  })
}

test('pruneLockFile keeps only the paths it is given', () => {
  const lock = parseLockFile(lockWithStalePath()) as LockFile
  expect(Object.keys(pruneLockFile(lock, ['varar/w.md']).oaths)).toEqual(['varar/w.md'])
})

test('pruneLockFile is a no-op when every path is still live', () => {
  const lock = parseLockFile(lockWithStalePath()) as LockFile
  expect(pruneLockFile(lock, ['varar/w.md', 'w.md'])).toEqual(lock)
})

test('pruneBaselines reports stale paths without update, and does not write', async () => {
  const store = memoryStore(lockWithStalePath())
  const before = store.contents

  expect(await pruneBaselines({ store, keepPaths: ['varar/w.md'] })).toEqual(['w.md'])
  // Reporting is not deleting: nothing is removed behind the author's back.
  expect(store.contents).toBe(before)
})

test('pruneBaselines drops stale paths under update', async () => {
  const store = memoryStore(lockWithStalePath())

  expect(await pruneBaselines({ store, keepPaths: ['varar/w.md'], update: true })).toEqual(['w.md'])
  expect(Object.keys((parseLockFile(store.contents ?? '') as LockFile).oaths)).toEqual([
    'varar/w.md',
  ])
})

test('pruneBaselines leaves a lock with no stale paths untouched', async () => {
  const store = memoryStore(lockWithStalePath())
  const before = store.contents

  expect(await pruneBaselines({ store, keepPaths: ['varar/w.md', 'w.md'], update: true })).toEqual(
    [],
  )
  // Byte-identical, not merely equivalent — an unnecessary rewrite would show up
  // as a spurious diff in every consumer's working tree.
  expect(store.contents).toBe(before)
})

test('pruneBaselines is a no-op when there is no baseline yet', async () => {
  const store = memoryStore()
  expect(await pruneBaselines({ store, keepPaths: ['varar/w.md'], update: true })).toEqual([])
  expect(store.contents).toBeNull()
})

// ---- Consumed sections (ADR 0016) are neither live nor drifted (#117) -------

function marketReg(withBuy = true): Registry {
  let r = addStep(createRegistry(), {
    expression: 'the market is open',
    expressionSourceFile: 'steps.ts',
    expressionSourceLine: 1,
    kind: 'stimulus',
    handler: () => {},
  })
  if (withBuy) {
    r = addStep(r, {
      expression: 'I buy {int} shares',
      expressionSourceFile: 'steps.ts',
      expressionSourceLine: 2,
      kind: 'stimulus',
      handler: () => {},
    })
  }
  return r
}

const HOISTED =
  '## The market\n\nNow the market is open.\n\n## Buying\n\n[The market](#the-market)\n\nI buy 3 shares.\n'

test('hoisting setup into a same-file referenced section is not drift', () => {
  const before = '## Buying\n\nNow the market is open. I buy 3 shares.\n'
  const beforeDoc = parse('m.md', before)
  const baseline = deriveOathBaseline(
    beforeDoc,
    plan(beforeDoc, marketReg(), buildWorkspace([beforeDoc])),
  )
  const doc = parse('m.md', HOISTED)
  // The old paragraph's closest match is now the consumed setup sentence: it
  // still runs, spliced in at the reference, so nothing drifted.
  expect(detectDrift(baseline, doc, plan(doc, marketReg(), buildWorkspace([doc])))).toEqual([])
})

test('a consumed section is not recorded, as when the whole file is referenced', () => {
  const doc = parse('m.md', HOISTED)
  const p = plan(doc, marketReg(), buildWorkspace([doc]))
  expect(p.consumed.map((s) => HOISTED.slice(s.startOffset, s.endOffset))).toEqual([
    'Now the market is open.',
  ])
  expect(liveExamples(doc, p)).toEqual(['[The market](#the-market)', 'I buy 3 shares'])
})

test('a paragraph outside the consumed section still drifts', () => {
  const doc = parse('m.md', HOISTED)
  const baseline = deriveOathBaseline(doc, plan(doc, marketReg(true), buildWorkspace([doc])))
  const drift = detectDrift(baseline, doc, plan(doc, marketReg(false), buildWorkspace([doc])))
  expect(bare(drift)).toEqual([{ name: 'I buy 3 shares', line: 9 }])
})

// ---- New examples: the inverse of drift (#120) ------------------------------

function sensorReg(expression: string): Registry {
  return addStep(createRegistry(), {
    expression,
    expressionSourceFile: 'steps.ts',
    expressionSourceLine: 1,
    kind: 'sensor',
    handler: () => {},
  })
}

const CAPTURE =
  'A buyer pays once. When the payment is captured, each owner is due their share.\n\n' +
  'Maya pays, and the payment should be captured.\n'

test('a rename that turns explanation into an example reports it as new', () => {
  const doc = parse('t.md', CAPTURE)
  const before = sensorReg('the payment should be captured')
  const baseline = deriveOathBaseline(doc, plan(doc, before, emptyWorkspace()))
  expect(baseline.paragraphs).toEqual(['Maya pays, and the payment should be captured'])
  // Renamed to read as a claim. The example itself no longer matches (that is
  // drift), and the intro paragraph now does — nobody edited it.
  const after = sensorReg('the payment is captured')
  expect(newExamples(baseline, doc, plan(doc, after, emptyWorkspace()))).toEqual([
    {
      text: 'A buyer pays once. When the payment is captured, each owner is due their share',
      line: 1,
    },
  ])
})

test('an example the baseline already knows, even reworded, is not new', () => {
  const doc = parse('w.md', 'I withdraw 40.')
  const baseline = { paragraphs: ['I withdraw 41'] }
  expect(newExamples(baseline, doc, plan(doc, reg(), emptyWorkspace()))).toEqual([])
})

test('nothing is new on a first run, when there is no baseline', () => {
  const doc = parse('w.md', 'I withdraw 40.')
  expect(newExamples(undefined, doc, plan(doc, reg(), emptyWorkspace()))).toEqual([])
})

test('the new-example notice names the oath, line and paragraph', () => {
  expect(newExampleNotice('varar/t.md', { text: 'When the payment is captured', line: 1 })).toBe(
    'varar: varar/t.md:1 became an example: "When the payment is captured" — if that sentence is explanation, reword it so it matches no step',
  )
})
