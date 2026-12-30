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
- **The `varar` MCP tools:** `init`, `list_steps`, `diagnostics`, `draft_step`,
  `list_prose`, `plan_rename`, `rename_step`, `accept_drift`, `accept_mismatch`,
  `add_to_group` and `add_to_lock`, so Claude reuses steps, drafts a new one in your project's
  style, renames one without silently losing a sentence, holds an oath written
  ahead of its code to running, and sees which paragraphs of an oath never ran.

## Staying up to date

Claude Code does not update plugins from this marketplace on its own until you
turn it on: `/plugin`, then Marketplaces, `varar`, auto-update. To update by
hand:

```text
claude plugin marketplace update varar
claude plugin update varar@varar
```

Then run `/reload-plugins`. When a newer Varar is released, the MCP tools tell
Claude so, once per session. Set `VARAR_NO_VERSION_CHECK=1` to stop them asking
the npm registry.

`/varar:varar-setup` offers to record the marketplace, with auto-update on, in
the project's `.claude/settings.json`, so teammates get the plugin suggested
and kept current.

The language server and MCP tools run through `npx`, so they need Node.js, even
in a Python, Java or Go project.
