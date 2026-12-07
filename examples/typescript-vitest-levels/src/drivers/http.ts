import type { AddressInfo } from 'node:net'
import { libraryServer } from '../server.ts'
import type { LibraryDriver } from './driver.ts'

// A slower level: starts the server on a free port and goes through its HTTP
// API. Disposing it stops the server again.
//
// This driver is the inverse of the server's adaptor. It turns each call into
// the request the server turns back into that call, and each response back
// into the value the server made it from. It holds no logic either.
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
    async [Symbol.asyncDispose]() {
      await new Promise((resolve) => server.close(resolve))
    },
  }
}
