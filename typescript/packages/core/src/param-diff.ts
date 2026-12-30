import { type CellMismatch, renderCellValue, type Side } from './cell-diff.ts'
import { deepEqual } from './deep-equal.ts'
import type { ParameterFormat } from './registry.ts'
import type { Span } from './span.ts'

// One side of a parameter mismatch: the parameter type's `format` when it has
// one (document notation — the only rendering conformance can pin), then the
// shared string/primitive/JSON chain, marked as a fallback. A throwing
// formatter falls through rather than masking the real mismatch.
function paramSide(value: unknown, format: ParameterFormat | undefined): Side<unknown> {
  if (format) {
    try {
      return { value, text: format(value) }
    } catch {
      // fall through to the generic rendering
    }
  }
  return { value, text: renderCellValue(value), fallback: true }
}

// Compare a sensor's returned inline actuals against the values captured from
// the document, and answer the ones that differ. `expected` is the captured
// arguments, `sourceTexts` the matched text at each parameter's span (the
// expected side's text), and `paramSpans` anchors each cell to the .md source.
// `formats` carries each parameter type's display formatter (or undefined),
// used only to render the actual side. The four arrays align 1:1 with `returned`; the caller validates
// length first.
export function compareParams(
  returned: ReadonlyArray<unknown>,
  expected: ReadonlyArray<unknown>,
  paramSpans: ReadonlyArray<Span>,
  sourceTexts: ReadonlyArray<string>,
  formats?: ReadonlyArray<ParameterFormat | undefined>,
): ReadonlyArray<CellMismatch> {
  const mismatches: CellMismatch[] = []
  for (let i = 0; i < expected.length; i++) {
    if (deepEqual(returned[i], expected[i])) continue
    const format = formats?.[i]
    const source = sourceTexts[i]
    const actual = paramSide(returned[i], format)
    mismatches.push({
      label: `cell ${i + 1}`,
      span: paramSpans[i] as Span,
      expected:
        source !== undefined
          ? { value: expected[i], text: source }
          : paramSide(expected[i], format),
      actual,
      // A text the type's `format` wrote is in the oath's notation (ADR 0024).
      ...(actual.fallback ? {} : { replacement: actual.text }),
    })
  }
  return mismatches
}
