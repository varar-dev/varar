import { createServer, type Server } from 'node:http'
import { addMoney, FEE_PER_DAY, GBP, type Loan, lateFee, mayBorrow } from './library.ts'

// The library as an HTTP API: the application the `http` driver talks to.
export function libraryServer(): Server {
  let loans: ReadonlyArray<Loan> = []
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
      loans = [...loans, { title: json.title, due: new Date(json.due) }]
      return send({})
    }
    if (req.method === 'POST' && url.pathname === '/returns') {
      const on = new Date(json.on)
      return send(loans.reduce((fee, loan) => addMoney(fee, lateFee(loan, on)), GBP(0)))
    }
    if (req.method === 'GET' && url.pathname === '/may-borrow') {
      return send({ granted: mayBorrow(loans, new Date(url.searchParams.get('on') ?? '')) })
    }
    if (req.method === 'GET' && url.pathname === '/fee-per-day') {
      return send(FEE_PER_DAY)
    }
    res.statusCode = 404
    res.end()
  })
}
