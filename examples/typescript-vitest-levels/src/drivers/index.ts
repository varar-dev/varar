import { directDriver } from './direct.ts'
import type { LibraryDriver } from './driver.ts'
import { httpDriver } from './http.ts'

const drivers: Record<string, () => LibraryDriver | Promise<LibraryDriver>> = {
  direct: directDriver,
  http: httpDriver,
}

const open = new Set<LibraryDriver>()

// LIBRARY_DRIVER picks the level. It defaults to the fastest one, and an
// unknown name fails: a typo must not quietly run the default.
export async function openDriver(): Promise<LibraryDriver> {
  const name = process.env.LIBRARY_DRIVER ?? 'direct'
  const create = drivers[name]
  if (!create) {
    throw new Error(`LIBRARY_DRIVER=${name}: expected one of ${Object.keys(drivers).join(', ')}`)
  }
  const driver = await create()
  open.add(driver)
  return driver
}

// An example's state never leaves the run, so afterEach can't reach its
// driver. openDriver remembers what it opened; this closes it.
export async function closeDrivers(): Promise<void> {
  const closing = [...open]
  open.clear()
  await Promise.all(closing.map((driver) => driver.close()))
}
