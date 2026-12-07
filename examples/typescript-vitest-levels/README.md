# Varar sample: the same oaths at several levels

A small, standalone sample project that runs the **same Markdown oaths against
two levels** of one system with [Varar](https://varar.dev) and vitest: directly
against the domain, and through an HTTP API.

The oaths and the step definitions are the same at both levels. Only the
**driver** the steps talk to changes. A Varar **group**, picked with
`VARAR_GROUP`, chooses both the level and which examples run at it.
The guide is [Run the same oaths at several levels](https://varar.dev/how-to/run-oaths-at-several-levels/).

## Run it

```sh
pnpm install
pnpm test        # direct: calls the domain in process
pnpm test:http   # http: starts the API and goes through it
```

`pnpm test:http` is `VARAR_GROUP=http vitest run`. `varar.config.json`
declares the `http` group as the examples tagged `@http`: `varar/library.md`
is tagged as a whole, so the HTTP run skips `varar/deep-thought.md`. An
undeclared group fails the run before any example runs.

## How it fits together

- **`varar/library.md`** is the oath. Nothing in it says which level it runs at.
- **`src/drivers/driver.ts`** is the interface: everything the steps need from
  the library, and nothing else.
- **`src/library.ts`** is the application: the one place that holds the loans
  and applies the rules. Every level ends up here.
- **`src/drivers/direct.ts`** calls it in process. **`src/drivers/http.ts`**
  turns each call into an HTTP request, and **`src/server.ts`** turns the
  request back into the same call. Neither driver nor the server holds any
  logic: they only translate, in opposite directions.
- **`src/drivers/index.ts`** opens the driver the group names.
- **`src/varar/library.steps.ts`** receives the group from Varar, puts the
  driver in the example's state, and hands it to `use` so Varar disposes it
  when the example ends. The steps call it and never ask which one it is.

`varar/deep-thought.md` is not part of the technique. Every sample project
carries it, because the monorepo's adapter smoke test probes it.

A browser level would be a third driver with the same interface, driving the
pages with Playwright.

## Versioning note

In the `varar-dev/varar` monorepo this project uses `workspace:*` dependencies;
in `varar-examples` the release sync pins them to the released npm packages.
