import type { AddressInfo } from 'node:net'
import { libraryServer } from '../server.ts'
import type { LibraryDriver } from './driver.ts'

// A slower level: starts the application on a free port and goes through its
// HTTP API. `close` stops it again.
export async function httpDriver(): Promise<LibraryDriver> {
  const server = libraryServer()
  await new Promise<void>((resolve) => server.listen(0, resolve))
  const base = `http://localhost:${(server.address() as AddressInfo).port}`

  const get = async (path: string) => {
    const res = await fetch(base + path)
    if (!res.ok) throw new Error(`GET ${path}: ${res.status}`)
    return res.json()
  }
  const post = async (path: string, body: unknown) => {
    const res = await fetch(base + path, { method: 'POST', body: JSON.stringify(body) })
    if (!res.ok) throw new Error(`POST ${path}: ${res.status}`)
    return res.json()
  }

  return {
    async lend(title, due) {
      await post('/loans', { title, due })
    },
    async returnAll(on) {
      return post('/returns', { on })
    },
    async mayBorrow(on) {
      return (await get(`/may-borrow?on=${on.toISOString()}`)).granted
    },
    async feePerDay() {
      return get('/fee-per-day')
    },
    async close() {
      await new Promise((resolve) => server.close(resolve))
    },
  }
}
