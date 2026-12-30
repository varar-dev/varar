# Varar examples

Small, standalone sample projects that run Markdown oaths as tests with
[Varar](https://varar.dev) — one project per language/test-framework
combination. Each is a complete project you can copy as the starting point
for your own.

The `.md` files in each project's `varar/` directory are the oaths — plain Markdown prose
that runs as tests. They are first-class: readable by anyone, owned by the
whole team, and checked against the code on every test run.

| Project | Stack | Run with | CI |
| --- | --- | --- | --- |
| [`typescript-vitest`](typescript-vitest) | TypeScript + vitest | `pnpm test` | [![typescript-vitest](https://github.com/varar-dev/varar-examples/actions/workflows/typescript-vitest.yml/badge.svg)](https://github.com/varar-dev/varar-examples/actions/workflows/typescript-vitest.yml) |
| [`typescript-vitest-levels`](typescript-vitest-levels) | TypeScript + vitest, two drivers | `pnpm test`, `pnpm test:http` | [![typescript-vitest-levels](https://github.com/varar-dev/varar-examples/actions/workflows/typescript-vitest-levels.yml/badge.svg)](https://github.com/varar-dev/varar-examples/actions/workflows/typescript-vitest-levels.yml) |
| [`kotlin-junit`](kotlin-junit) | Kotlin + JUnit + Gradle | `./gradlew test` | [![kotlin-junit](https://github.com/varar-dev/varar-examples/actions/workflows/kotlin-junit.yml/badge.svg)](https://github.com/varar-dev/varar-examples/actions/workflows/kotlin-junit.yml) |
| [`kotlin-kotest`](kotlin-kotest) | Kotlin + Kotest + Gradle | `./gradlew test` | [![kotlin-kotest](https://github.com/varar-dev/varar-examples/actions/workflows/kotlin-kotest.yml/badge.svg)](https://github.com/varar-dev/varar-examples/actions/workflows/kotlin-kotest.yml) |
| [`java-junit-maven`](java-junit-maven) | Java + JUnit + Maven | `mvn test` | [![java-junit-maven](https://github.com/varar-dev/varar-examples/actions/workflows/java-junit-maven.yml/badge.svg)](https://github.com/varar-dev/varar-examples/actions/workflows/java-junit-maven.yml) |
| [`java-junit-gradle`](java-junit-gradle) | Java + JUnit + Gradle | `./gradlew test` | [![java-junit-gradle](https://github.com/varar-dev/varar-examples/actions/workflows/java-junit-gradle.yml/badge.svg)](https://github.com/varar-dev/varar-examples/actions/workflows/java-junit-gradle.yml) |
| [`python-pytest`](python-pytest) | Python + pytest | `uv run pytest` | [![python-pytest](https://github.com/varar-dev/varar-examples/actions/workflows/python-pytest.yml/badge.svg)](https://github.com/varar-dev/varar-examples/actions/workflows/python-pytest.yml) |
| [`python-unittest`](python-unittest) | Python + unittest | `uv run python -m unittest` | [![python-unittest](https://github.com/varar-dev/varar-examples/actions/workflows/python-unittest.yml/badge.svg)](https://github.com/varar-dev/varar-examples/actions/workflows/python-unittest.yml) |
| [`ruby-rspec`](ruby-rspec) | Ruby + RSpec | `bundle exec rspec` | [![ruby-rspec](https://github.com/varar-dev/varar-examples/actions/workflows/ruby-rspec.yml/badge.svg)](https://github.com/varar-dev/varar-examples/actions/workflows/ruby-rspec.yml) |
| [`ruby-minitest`](ruby-minitest) | Ruby + Minitest | `bundle exec rake test` | [![ruby-minitest](https://github.com/varar-dev/varar-examples/actions/workflows/ruby-minitest.yml/badge.svg)](https://github.com/varar-dev/varar-examples/actions/workflows/ruby-minitest.yml) |
| [`rust-cargotest`](rust-cargotest) | Rust + cargo test | `cargo test` | [![rust-cargotest](https://github.com/varar-dev/varar-examples/actions/workflows/rust-cargotest.yml/badge.svg)](https://github.com/varar-dev/varar-examples/actions/workflows/rust-cargotest.yml) |
| [`csharp-vstest`](csharp-vstest) | C# + dotnet test | `dotnet test` | [![csharp-vstest](https://github.com/varar-dev/varar-examples/actions/workflows/csharp-vstest.yml/badge.svg)](https://github.com/varar-dev/varar-examples/actions/workflows/csharp-vstest.yml) |
| [`go-gotest`](go-gotest) | Go + go test | `go test` | [![go-gotest](https://github.com/varar-dev/varar-examples/actions/workflows/go-gotest.yml/badge.svg)](https://github.com/varar-dev/varar-examples/actions/workflows/go-gotest.yml) |
| [`dart-test`](dart-test) | Dart + package:test | `dart test` | [![dart-test](https://github.com/varar-dev/varar-examples/actions/workflows/dart-test.yml/badge.svg)](https://github.com/varar-dev/varar-examples/actions/workflows/dart-test.yml) |
| [`flutter-test`](flutter-test) | Flutter + flutter test (widget tests) | `flutter test` | [![flutter-test](https://github.com/varar-dev/varar-examples/actions/workflows/flutter-test.yml/badge.svg)](https://github.com/varar-dev/varar-examples/actions/workflows/flutter-test.yml) |

`typescript-vitest` implements the full example set; the other projects
implement a feature-covering subset — `hello-varar` (basic steps),
`deep-thought` (a one-sensor oath), `returns` (a pharmacy whose rule, and the reason for it, live in the oath), `tables-and-docstrings` (whole tables +
doc strings), `yahtzee` and `roman-numerals` (header-bound table rows), and
`library` (custom parameter types that pair `parse` with `format`, so a
mismatch renders in the document's own notation — money, dates, and an
emphasised title where the markup *is* the parameter).

`typescript-vitest-levels` is a different kind of sample. It runs the `library`
oath against two levels of one system — the domain directly, and an HTTP API —
with the same steps and a driver chosen by an environment variable. Its copies
of the oaths are plain files, not symlinks.

## Where these files live

The source of truth is the [`varar-dev/varar`](https://github.com/varar-dev/varar)
monorepo's `examples/` directory, where the projects run against the local
build on every push (in there, the subset projects' `varar/*.md` files are
symlinks to the `typescript-vitest` originals). On every release they are synced —
symlinks resolved, versions pinned to the release — to
[`varar-dev/varar-examples`](https://github.com/varar-dev/varar-examples). Send
changes to `varar-dev/varar`.
