import { steps } from '@varar/varar'

const { sensor } = steps(() => ({}))

// How far apart the two days are decides the verdict: the same day is high,
// up to two days medium, three days low, and beyond that no match.
function verdict(paid: string, posted: string): string {
  const days = Math.abs(Number(posted) - Number(paid))
  if (days === 0) return 'high'
  if (days <= 2) return 'medium'
  if (days === 3) return 'low'
  return 'no match'
}

// A whole-table check that returns records with only the column it computes
// (#114): the inputs and the "why" column are for people, and are not checked.
sensor('Each pair below is judged on its days alone:', (_s, rows: string[][]) =>
  rows.slice(1).map(([paid, posted]) => ({ verdict: verdict(paid ?? '', posted ?? '') })),
)

// A misspelt key names no column, so it is a shape error rather than a row
// that silently checks nothing.
sensor('Each pair below is judged with a typo:', (_s, rows: string[][]) =>
  rows.slice(1).map(() => ({ verdcit: 'high' })),
)
