# Varar for Claude Code

[Varar](https://varar.dev) runs Markdown oaths as tests: a sentence that matches
a step expression runs against your code, and the rest is documentation. This
plugin gives Claude what it needs to work with them, in any of Varar's
languages.

```text
/plugin marketplace add varar-dev/varar
/plugin install varar@varar
```

Then ask Claude to set Varar up, or run `/varar:varar-setup`.

## What it adds

- **`/varar:varar-setup`** detects your language and test framework, installs and
  configures Varar, runs a first oath and makes it fail on purpose. It can also
  recommend the VS Code / Cursor extension and record your project's Varar
  style.
- **`/varar:varar-analyze`** brings Varar to a codebase that already exists. It
  surveys the code, interviews you about the rules it is meant to follow, and
  writes the first oaths from your answers, leaving the rules the code breaks
  in your backlog. It does the same for a prototype that was built ahead of
  its specification, before the prototype is kept.
- **The `varar` skill** teaches Claude how oaths behave: how a sentence matches
  a step, where an example begins and ends, drift, and how to write steps.
  Your project's taste wins: put a `## Varar style` section in `AGENTS.md` or
  `CLAUDE.md`, and the skill defers to it.
- **The Varar language server** for Markdown, so Claude sees drift, ambiguous
  matches and near misses right after it edits an oath.
- **The `varar` MCP tools:** `list_steps`, `diagnostics`, `plan_rename`,
  `rename_step` and `accept_drift`, so Claude reuses steps and renames one
  without silently losing a sentence.

The language server and MCP tools run through `npx`, so they need Node.js, even
in a Python, Java or Go project.
