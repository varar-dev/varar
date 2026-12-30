---
pagefind: false
banner:
  content: This page is from the old docs. It is being replaced.
title: Run oaths through vitest
description: Wire the Varar plugin into vitest so your Markdown oaths run inside your existing test suite.
---

This guide shows you how to run Varar oaths as part of a vitest suite — one
runner, one watch mode, one CI job.

It assumes Varar is already set up in your repo. If not, start with
[Get started on your computer](/old/tutorials/get-started/).

## 1. Install the adapter

```bash
pnpm add -D @varar/vitest vitest
```

Your step definitions keep importing `@varar/varar` — never the adapter.

## 2. Wire the plugin into vitest

In `vitest.config.ts`:

```ts
import vararPlugin from '@varar/vitest'
import { VararResultsReporter } from '@varar/vitest/reporter'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [vararPlugin()],
  test: {
    reporters: ['default', new VararResultsReporter()],
  },
})
```

## 3. Let varar.config.json decide what is an oath

The plugin reads `varar.config.json` and drives vitest's own `include`/`exclude`
from it — you don't repeat the globs in the vitest config:

```json
{
  "docs": {
    "include": ["varar/**/*.md"],
    "exclude": ["varar/drafts/**"]
  },
  "steps": ["src/varar/**/*.steps.ts"]
}
```

A file is an oath iff it matches the `docs.include` globs (minus `docs.exclude`).
The same config is consulted by the language server and the MCP server, so all
three always agree.

The plugin does this by **replacing** vitest's `test.include` and `test.exclude`
(vitest's default excludes, like `node_modules`, are kept). In a repo that also
has ordinary unit tests, scope the plugin to its own project so it doesn't
clobber their globs:

```ts
export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['src/**/*.test.ts'] } },
      { plugins: [vararPlugin()], test: { name: 'oaths' } },
    ],
  },
})
```

## 4. Run

```bash
npx vitest run
```

Your `.md` oaths now appear as test files in vitest's output, watch mode, and
CI reporting, next to your ordinary `*.test.ts` files.

## Accept drift

When a paragraph that used to be an example stops matching any step, the run
fails as [drift](/old/reference/examples/#drift-detection). Accepting it is one
command — the same one every other port uses:

```bash
VARAR_UPDATE=1 npx vitest run   # go green AND re-record varar.lock
```

The plugin never writes during a transform; the reporter records the baseline at
the end of the run.

`VARAR_UPDATE` is read where you typed the command, not where the oaths run, so
it also works when a pool runs them somewhere that can't see your shell's
environment — such as workerd under `@cloudflare/vitest-pool-workers`, or a
browser. There's nothing to forward.

Commit the updated `varar.lock` — that is what makes the acknowledgment
visible in review.

## Set-up and tear-down

Varar has no lifecycle hooks of its own. Use vitest's native `beforeEach` /
`afterEach`, or its `globalSetup`, for anything the whole run needs (a database
started once, a server shared by every example).

What one example's state acquires, its factory releases. Hand the resource to
`use`, and Varar disposes it when the example ends, whatever happened:

```ts
const { stimulus, sensor } = steps(async ({ use }) => ({
  page: use(await openPage()),
}))
```

`use` takes anything that implements `Symbol.asyncDispose` or `Symbol.dispose`.
See [Releasing what the state acquired](/old/reference/stimuli/#releasing-what-the-state-acquired).
