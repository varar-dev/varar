import { createLibrary } from '../library.ts'
import type { LibraryDriver } from './driver.ts'

// The fastest level: the application itself, in process. There is nothing to
// translate, so this driver only makes each call async. It holds no logic.
export function directDriver(): LibraryDriver {
  const library = createLibrary()
  return {
    lend: async (title, due) => library.lend(title, due),
    returnAll: async (on) => library.returnAll(on),
    mayBorrow: async (on) => library.mayBorrow(on),
    feePerDay: async () => library.feePerDay(),
    [Symbol.asyncDispose]: async () => {},
  }
}
