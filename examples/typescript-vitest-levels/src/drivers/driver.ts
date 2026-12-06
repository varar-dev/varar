import type { Money } from '../library.ts'

// Everything the steps need from the library, and nothing else. The steps talk
// only to this interface, so they never know which level they are running at.
export interface LibraryDriver {
  lend(title: string, due: Date): Promise<void>
  returnAll(on: Date): Promise<Money>
  mayBorrow(on: Date): Promise<boolean>
  feePerDay(): Promise<Money>
  close(): Promise<void>
}
