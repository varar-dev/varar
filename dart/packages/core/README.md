# varar_core

The pure [Varar](https://varar.dev) pipeline for Dart: Markdown → AST → plan →
execution, plus the diffs, drift detection and conformance projections every
Varar port shares. No filesystem, no globals, no test framework.

You rarely depend on this directly. To write oaths and steps, use
[`varar`](https://pub.dev/packages/varar) with
[`varar_test`](https://pub.dev/packages/varar_test).
