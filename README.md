# Varar

**Executable Markdown documentation for humans and agents — turn your docs into tests.**

Varar lets you write plain-Markdown examples that read like prose, then runs them
as tests: if the code stops doing what the documentation says, the test fails.
It closes the gap where code, tests, and docs quietly drift apart — so a
programmer or coding agent that breaks the oath gets caught, every time.

## An oath

An oath is a promise about the software, written as ordinary Markdown. No
keywords, no special syntax:

```markdown
# The library

Maya borrowed *Emma*, due back on June 1, 2026.
She returns it on June 6, 2026 and owes a £2.50 late fee — 50p for each day overdue.
```

## Its steps

Step definitions bind phrases in those sentences to code. A **stimulus** acts on
the software; a **sensor** reads it and returns what it found. Everything no
step matches stays prose, for the reader alone.

```ts
import { steps } from '@varar/varar'
import { addMoney, FEE_PER_DAY, GBP, type Loan, lateFee } from '../library.ts'

const { stimulus, sensor } = steps(() => ({
  loans: [] as ReadonlyArray<Loan>,
  fee: GBP(0),
}))
// .param('date', …) and .param('money', …) teach Varar to read
// "June 1, 2026" as a Date and "£2.50" as Money — and to write them back.

stimulus('borrowed {emph}, due back on {date}', (state, title, due) => ({
  ...state,
  loans: [...state.loans, { title, due }],
}))

stimulus('returns it on {date}', (state, returnedOn) => ({
  ...state,
  fee: state.loans.reduce((fee, loan) => addMoney(fee, lateFee(loan, returnedOn)), GBP(0)),
}))

sensor('owes a {money} late fee', (state) => state.fee)

sensor('{money} for each day overdue', () => FEE_PER_DAY)
```

There are no assertions. A sensor returns a value, and Varar compares it with
what the Markdown says.

## A broken oath

Now someone raises the fee to 60p a day and leaves the documentation alone. The
oath runs in your existing test framework — vitest here — and it is broken:

```text
 ❯ varar/library.md (3 tests | 1 failed)
   × The library › Maya borrowed *Emma*, due back on June 1, 2026

 FAIL  varar/library.md > The library › Maya borrowed *Emma*, due back on June 1, 2026
CellMismatchError: cell 1: expected £2.50 but was £3.00

Expected: "£2.50"
Received: "£3.00"

 ❯ owes a £2.50 late fee varar/library.md:5:43
```

The failure points into the Markdown — line 5, column 43 of the full file, the
`£2.50` itself — so an editor underlines the words that are no longer true. Fix the code or fix
the documentation; either way they agree again.

This example is [`library.md`](examples/typescript-vitest/varar/library.md) and
[`library.steps.ts`](examples/typescript-vitest/src/varar/library.steps.ts) in
the TypeScript sample project (output trimmed).

## Get started

```bash
pnpm add -D @varar/varar @varar/vitest vitest
```

- [Try it in the browser](https://varar.dev/tutorials/try-varar/) — nothing to install.
- [Get started on your computer](https://varar.dev/tutorials/get-started/) — in
  TypeScript, Java, Kotlin, Python, Ruby, Rust, C#, Go or Dart.
- [Example projects](examples/) — one per language and test framework.
- [Connect a coding agent](https://varar.dev/how-to/connect-a-coding-agent/) —
  the Claude Code plugin, agent skills and the MCP server.

Full documentation is at [varar.dev](https://varar.dev).

## Nine languages, one behaviour

Varar behaves the same in TypeScript, Java, Kotlin, Python, Ruby, Rust, C#, Go
and Dart. A shared, language-neutral [conformance](conformance/) corpus holds
every port to it.

## Build & coverage

CI status and line/branch coverage per port. Build badges reflect each port's
workflow on `main`; coverage is distilled from each tool's native report into
[`coverage.json`](coverage.json) and refreshed by `make coverage`.

<!-- coverage:start -->
| Port | Build | Line coverage | Branch coverage |
| --- | --- | --- | --- |
| TypeScript | [![Build](https://github.com/varar-dev/varar/actions/workflows/typescript.yml/badge.svg?branch=main)](https://github.com/varar-dev/varar/actions/workflows/typescript.yml) | ![88.7%](https://img.shields.io/badge/coverage-88.7%25-green) | ![77.5%](https://img.shields.io/badge/coverage-77.5%25-yellowgreen) |
| Java / Kotlin | [![Build](https://github.com/varar-dev/varar/actions/workflows/java.yml/badge.svg?branch=main)](https://github.com/varar-dev/varar/actions/workflows/java.yml) | ![94.2%](https://img.shields.io/badge/coverage-94.2%25-brightgreen) | ![81.9%](https://img.shields.io/badge/coverage-81.9%25-green) |
| Python | [![Build](https://github.com/varar-dev/varar/actions/workflows/python.yml/badge.svg?branch=main)](https://github.com/varar-dev/varar/actions/workflows/python.yml) | ![97.0%](https://img.shields.io/badge/coverage-97.0%25-brightgreen) | ![91.3%](https://img.shields.io/badge/coverage-91.3%25-brightgreen) |
| Ruby | [![Build](https://github.com/varar-dev/varar/actions/workflows/ruby.yml/badge.svg?branch=main)](https://github.com/varar-dev/varar/actions/workflows/ruby.yml) | ![97.5%](https://img.shields.io/badge/coverage-97.5%25-brightgreen) | ![84.1%](https://img.shields.io/badge/coverage-84.1%25-green) |
| Rust | [![Build](https://github.com/varar-dev/varar/actions/workflows/rust.yml/badge.svg?branch=main)](https://github.com/varar-dev/varar/actions/workflows/rust.yml) | ![93.0%](https://img.shields.io/badge/coverage-93.0%25-brightgreen) | ![n/a](https://img.shields.io/badge/coverage-n%2Fa-lightgrey) |
| C# | [![Build](https://github.com/varar-dev/varar/actions/workflows/dotnet.yml/badge.svg?branch=main)](https://github.com/varar-dev/varar/actions/workflows/dotnet.yml) | ![90.8%](https://img.shields.io/badge/coverage-90.8%25-brightgreen) | ![82.5%](https://img.shields.io/badge/coverage-82.5%25-green) |
| Go | [![Build](https://github.com/varar-dev/varar/actions/workflows/go.yml/badge.svg?branch=main)](https://github.com/varar-dev/varar/actions/workflows/go.yml) | ![87.7%](https://img.shields.io/badge/coverage-87.7%25-green) | ![n/a](https://img.shields.io/badge/coverage-n%2Fa-lightgrey) |
| Dart | [![Build](https://github.com/varar-dev/varar/actions/workflows/dart.yml/badge.svg?branch=main)](https://github.com/varar-dev/varar/actions/workflows/dart.yml) | ![93.9%](https://img.shields.io/badge/coverage-93.9%25-brightgreen) | ![n/a](https://img.shields.io/badge/coverage-n%2Fa-lightgrey) |
<!-- coverage:end -->

## Development

This is a multi-language monorepo. Build and test every port from the repo root:

```bash
make            # build + test all ports (same gates as CI)
make typescript # one port at a time: typescript / python / java / ruby / rust / dotnet / go / dart
make coverage   # test with coverage in every port + regenerate coverage.json
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full workflow and
[CLAUDE.md](CLAUDE.md) for the repository layout and architectural principles.

## License

[MIT](LICENSE)
