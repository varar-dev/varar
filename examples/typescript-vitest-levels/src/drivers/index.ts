import { directDriver } from './direct.ts'
import type { LibraryDriver } from './driver.ts'
import { httpDriver } from './http.ts'

const drivers: Record<string, () => LibraryDriver | Promise<LibraryDriver>> = {
  direct: directDriver,
  http: httpDriver,
}

// LIBRARY_DRIVER picks the level. It defaults to the fastest one, and an
// unknown name fails: a typo must not quietly run the default.
export async function openDriver(): Promise<LibraryDriver> {
  const name = process.env.LIBRARY_DRIVER ?? 'direct'
  const create = drivers[name]
  if (!create) {
    throw new Error(`LIBRARY_DRIVER=${name}: expected one of ${Object.keys(drivers).join(', ')}`)
  }
  return create()
}
