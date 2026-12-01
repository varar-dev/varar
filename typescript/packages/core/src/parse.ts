import type { Doc } from './ast.ts'
import { scan } from './scanner.ts'
import { lineIndex } from './span.ts'
import { structure } from './structurer.ts'

export function parse(path: string, source: string): Doc {
  const lineStarts = lineIndex(source)
  return structure(path, source, scan(source, lineStarts), lineStarts)
}
