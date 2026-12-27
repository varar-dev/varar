---
pagefind: false
banner:
  content: This page is from the old docs. It is being replaced.
title: Run the same oaths at several levels
description: Run one set of oaths against the domain, an HTTP API or a browser by putting a driver between the steps and the system, and choosing the level with a Varar group.
---

This guide shows you how to run the same oaths against more than one level of
your system: directly against the domain for speed, and through an HTTP API, a
browser or a real database for confidence. The oaths and the steps stay the
same. Only the **driver** the steps talk to changes.

Nothing here is specific to browsers. The same steps apply to an in-memory store
versus a SQL database, or a fake payment gateway versus a sandbox one.

The code is TypeScript with vitest, and is taken from the
[`typescript-vitest-levels`](https://github.com/varar-dev/varar/tree/main/examples/typescript-vitest-levels)
example project, which you can clone and run. The technique is the same in every
port: it uses the state factory you already pass to `steps` (or `Steps.state`)
and a [group](/old/reference/configuration/#groups) in `varar.config.json`.

## Before you start

- Oaths that already run. If not, start with
  [Get started on your computer](/old/tutorials/get-started/).
- Steps written at the altitude of the domain ("Maya borrowed *Emma*"), not of
  one interface ("I click the Borrow button"). A step that names a button can
  only ever run through the level that has the button. See
  [Thin steps](/old/explanation/thin-steps/).

## 1. Describe what the steps need as an interface

List the operations your steps perform on the system, and nothing else. This is
the driver interface:

```ts
// src/drivers/driver.ts
import type { Money } from '../library.ts'

export interface LibraryDriver extends AsyncDisposable {
  lend(title: string, due: Date): Promise<void>
  returnAll(on: Date): Promise<Money>
  mayBorrow(on: Date): Promise<boolean>
  feePerDay(): Promise<Money>
}
```

A driver may hold something that must be let go of — a server, a browser page —
so it extends `AsyncDisposable`: JavaScript's own way of saying a value must be
released.

Make every method async, even if the first driver doesn't need it. The slower
drivers will.

## 2. Make the steps talk only to the driver

Put the driver in the example's state, and have each step call it:

```ts
// src/varar/library.steps.ts
import { steps } from '@varar/varar'
import { openDriver } from '../drivers/index.ts'
import { GBP } from '../library.ts'

const { stimulus, sensor } = steps(async ({ use, group }) => ({
  library: use(await openDriver(group)),
  fee: GBP(0),
  granted: false,
}))

stimulus('borrowed {emph}, due back on {date}', async (state, title, due) => {
  await state.library.lend(title, due)
})

stimulus('returns it on {date}', async (state, returnedOn) => ({
  ...state,
  fee: await state.library.returnAll(returnedOn),
}))

sensor('owes a {money} late fee', (state) => state.fee)

sensor('{money} for each day overdue', (state) => state.library.feePerDay())
```

The factory runs once per example, so every example gets a fresh driver.
`group` says which level to open (step 4), and `use` has Varar dispose the
driver when the example ends (step 5). A
stimulus whose effect lives entirely in the system returns nothing, which leaves
the state as it was. A sensor may return the driver's promise directly: Varar
awaits it before comparing.

The steps must not know which driver they have. If a step needs
`if (driver === 'browser')`, the interface is missing an operation: add it and
implement it in each driver.

## 3. Write one driver per level

Keep the logic in one place that every level reaches. Here that is the
application object the steps would otherwise have called directly:

```ts
// src/library.ts
export interface Library {
  lend(title: string, due: Date): void
  returnAll(on: Date): Money
  mayBorrow(on: Date): boolean
  feePerDay(): Money
}

export function createLibrary(): Library {
  // holds the loans and applies the rules
}
```

The fastest driver is that object, in process. There is nothing to translate,
so the driver only makes each call async:

```ts
// src/drivers/direct.ts
import { createLibrary } from '../library.ts'
import type { LibraryDriver } from './driver.ts'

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
```

A slower one goes through the HTTP API. It starts the server on a free port,
turns each call into a request and each response back into a value, and stops
the server when it is disposed:

```ts
// src/drivers/http.ts
import type { AddressInfo } from 'node:net'
import { libraryServer } from '../server.ts'
import type { LibraryDriver } from './driver.ts'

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
```

The server does the opposite: it turns each request back into the call on
`Library`, and the result into a response. A browser driver has the same shape:
`lend` fills in and submits the loan form with Playwright, `returnAll` reads the
fee off the page, and disposing it closes the page.

Two rules keep the levels honest:

- **A driver holds no business logic.** It only translates. If a driver
  computes a fee or decides whether a loan is allowed, the levels can disagree
  for reasons that have nothing to do with the system.
- **Every driver implements every method for real.** Don't leave a method empty
  in a slow driver to save time: the example would pass there without having
  checked anything.

[Why the same oath is kept at every level](/old/explanation/one-oath-many-levels/)
explains what makes this work, and what a failure at only one level tells you.

## 4. Choose the level with a group

Declare one [group](/old/reference/configuration/#groups) per slow level in
`varar.config.json`. A group says which examples run at that level; here, the
ones tagged `@http`:

```json
{
  "groups": {
    "http": { "select": "tag", "tags": ["http"] }
  }
}
```

Tag what must run through HTTP with a [tag comment](/old/reference/examples/#tags).
Above the first heading, it tags the whole oath:

```markdown
<!-- @http -->
# The library
```

`VARAR_GROUP` picks the group for a run, and Varar hands its name to the state
factory as `group`. One function turns it into a driver:

```ts
// src/drivers/index.ts
import { directDriver } from './direct.ts'
import type { LibraryDriver } from './driver.ts'
import { httpDriver } from './http.ts'

const drivers: Record<string, () => LibraryDriver | Promise<LibraryDriver>> = {
  direct: directDriver,
  http: httpDriver,
}

export async function openDriver(group: string | undefined): Promise<LibraryDriver> {
  const create = (group !== undefined ? drivers[group] : undefined) ?? directDriver
  return create()
}
```

A run without a group gets the fastest driver, so a plain test run is the
quick one. A group that is not a level, such as a `smoke` group, gets it too.
You don't need to guard against typos: Varar fails the run before any example
runs when `VARAR_GROUP` names a group the config does not declare.

The examples outside the group are skipped, and reported as skipped by your
test framework, so the slow level runs only what you tagged for it.

## 5. Close the driver after each example

The steps' factory opens the driver and hands it to `use`. Varar disposes it
when the example ends — after a pass, after a failure, and when a later
acquisition in the factory throws:

```ts
// src/varar/library.steps.ts
const { stimulus, sensor } = steps(async ({ use }) => ({
  library: use(await openDriver()),
  fee: GBP(0),
}))
```

The driver opts in by implementing `Symbol.asyncDispose`, as the HTTP driver
above does. A driver that wants evidence when an example fails — a screenshot,
the server's log — reads `failure` from the same run context in its dispose.
See [Releasing what the state acquired](/old/reference/stimuli/#releasing-what-the-state-acquired).

If starting the system once per example is too slow, start it once per run in
vitest's `globalSetup` instead, and have the driver reset its data rather than
restart it.

## 6. Run each level

```bash
npx vitest run                     # direct: every example
VARAR_GROUP=http npx vitest run    # through the HTTP API: the @http examples
```

Give each level a script, and run the slow ones as separate CI jobs so the fast
one reports first:

```json
{
  "scripts": {
    "test": "vitest run",
    "test:http": "VARAR_GROUP=http vitest run"
  }
}
```

## What to expect

- **A level runs its group.** The group decides *whether* an example runs at a
  level, and the driver *how*. An example outside the group is reported as
  skipped, never as passed.
- **The slow levels find different bugs.** The direct level checks the business
  rules. A slower level mostly checks that its own layer is wired correctly:
  routing, serialisation, markup. A value that survives the domain can still
  come back from JSON as the wrong type, so compare what the driver returns
  carefully.
- **A failure reads the same at every level.** The mismatch is reported against
  the same sentence of the same oath, whichever driver produced it.
- **Each level keeps its own run results.** A run without a group writes
  `.varar/<oath>.json`, and a group run writes `.varar/<group>/<oath>.json`, so
  the HTTP run doesn't overwrite the direct one. Your editor shows the run that
  finished last.
