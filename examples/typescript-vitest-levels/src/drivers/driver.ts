import type { Money } from '../library.ts'

// Everything the steps need from the library, and nothing else. The steps talk
// only to this interface, so they never know which level they are running at.
//
// A driver may hold something that must be let go of — a server, a browser
// page — so it implements JavaScript's disposal protocol. The steps' factory
// hands it to `use`, and Varar disposes it when the example ends.
export interface LibraryDriver extends AsyncDisposable {
  lend(title: string, due: Date): Promise<void>
  returnAll(on: Date): Promise<Money>
  mayBorrow(on: Date): Promise<boolean>
  feePerDay(): Promise<Money>
}
