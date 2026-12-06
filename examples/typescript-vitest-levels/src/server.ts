import { createServer, type Server } from 'node:http'
import { createLibrary } from './library.ts'

// The library behind an HTTP API. This is an adaptor and holds no logic: it
// turns each request back into the call it stands for, and the result into a
// response. The `http` driver does the opposite on the other side.
export function libraryServer(): Server {
  const library = createLibrary()
  return createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const json = body ? JSON.parse(body) : {}
    const url = new URL(req.url ?? '/', 'http://localhost')
    const send = (value: unknown) => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(value))
    }

    if (req.method === 'POST' && url.pathname === '/loans') {
      library.lend(json.title, new Date(json.due))
      return send({})
    }
    if (req.method === 'POST' && url.pathname === '/returns') {
      return send(library.returnAll(new Date(json.on)))
    }
    if (req.method === 'GET' && url.pathname === '/may-borrow') {
      return send({ granted: library.mayBorrow(new Date(url.searchParams.get('on') ?? '')) })
    }
    if (req.method === 'GET' && url.pathname === '/fee-per-day') {
      return send(library.feePerDay())
    }
    res.statusCode = 404
    res.end()
  })
}
