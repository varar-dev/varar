import { directDriver } from './direct.ts'
import type { LibraryDriver } from './driver.ts'
import { httpDriver } from './http.ts'

const drivers: Record<string, () => LibraryDriver | Promise<LibraryDriver>> = {
  direct: directDriver,
  http: httpDriver,
}

// The group VARAR_GROUP picked names the level. A run with no group, or with a
// group that is not a level (such as `smoke`), uses the fastest driver. Varar
// has already refused a group varar.config.json does not declare.
export async function openDriver(group: string | undefined): Promise<LibraryDriver> {
  const create = (group !== undefined ? drivers[group] : undefined) ?? directDriver
  return create()
}
