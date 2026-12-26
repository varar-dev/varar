# Varar

**Executable Markdown documentation for humans and agents — turn your docs into tests.**

Varar lets you write plain-Markdown examples that read like prose, then runs them
as tests: if the code stops doing what the documentation says, the test fails.
It closes the gap where code, tests, and docs quietly drift apart — so a
programmer or coding agent that breaks the oath gets caught, every time.

📖 **Full documentation, tutorials, and a live browser playground:
[varar.dev](https://varar.dev)**

Varar is a multi-language project with the same behaviour across eight ports —
TypeScript, Java, Kotlin, Python, Ruby, Rust, C#, and Go — verified by a shared,
language-neutral [conformance](conformance/) corpus. A ninth port, Dart, is in progress.

## Build & coverage

CI status and line/branch coverage per port. Build badges reflect each port's
workflow on `main`; coverage is distilled from each tool's native report into
[`coverage.json`](coverage.json) and refreshed by `make coverage`.

<!-- coverage:start -->
| Port | Build | Line coverage | Branch coverage |
| --- | --- | --- | --- |
| TypeScript | [![Build](https://github.com/varar-dev/varar/actions/workflows/typescript.yml/badge.svg?branch=main)](https://github.com/varar-dev/varar/actions/workflows/typescript.yml) | ![85.1%](https://img.shields.io/badge/coverage-85.1%25-green) | ![74.4%](https://img.shields.io/badge/coverage-74.4%25-yellowgreen) |
| Java / Kotlin | [![Build](https://github.com/varar-dev/varar/actions/workflows/java.yml/badge.svg?branch=main)](https://github.com/varar-dev/varar/actions/workflows/java.yml) | ![94.1%](https://img.shields.io/badge/coverage-94.1%25-brightgreen) | ![81.3%](https://img.shields.io/badge/coverage-81.3%25-green) |
| Python | [![Build](https://github.com/varar-dev/varar/actions/workflows/python.yml/badge.svg?branch=main)](https://github.com/varar-dev/varar/actions/workflows/python.yml) | ![96.8%](https://img.shields.io/badge/coverage-96.8%25-brightgreen) | ![90.6%](https://img.shields.io/badge/coverage-90.6%25-brightgreen) |
| Ruby | [![Build](https://github.com/varar-dev/varar/actions/workflows/ruby.yml/badge.svg?branch=main)](https://github.com/varar-dev/varar/actions/workflows/ruby.yml) | ![96.5%](https://img.shields.io/badge/coverage-96.5%25-brightgreen) | ![81.6%](https://img.shields.io/badge/coverage-81.6%25-green) |
| Rust | [![Build](https://github.com/varar-dev/varar/actions/workflows/rust.yml/badge.svg?branch=main)](https://github.com/varar-dev/varar/actions/workflows/rust.yml) | ![92.8%](https://img.shields.io/badge/coverage-92.8%25-brightgreen) | ![n/a](https://img.shields.io/badge/coverage-n%2Fa-lightgrey) |
| C# | [![Build](https://github.com/varar-dev/varar/actions/workflows/dotnet.yml/badge.svg?branch=main)](https://github.com/varar-dev/varar/actions/workflows/dotnet.yml) | ![90.2%](https://img.shields.io/badge/coverage-90.2%25-brightgreen) | ![81.4%](https://img.shields.io/badge/coverage-81.4%25-green) |
| Go | [![Build](https://github.com/varar-dev/varar/actions/workflows/go.yml/badge.svg?branch=main)](https://github.com/varar-dev/varar/actions/workflows/go.yml) | ![86.9%](https://img.shields.io/badge/coverage-86.9%25-green) | ![n/a](https://img.shields.io/badge/coverage-n%2Fa-lightgrey) |
| Dart | [![Build](https://github.com/varar-dev/varar/actions/workflows/dart.yml/badge.svg?branch=main)](https://github.com/varar-dev/varar/actions/workflows/dart.yml) | ![93.1%](https://img.shields.io/badge/coverage-93.1%25-brightgreen) | ![n/a](https://img.shields.io/badge/coverage-n%2Fa-lightgrey) |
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
