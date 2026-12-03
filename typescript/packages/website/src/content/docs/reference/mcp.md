---
title: varar mcp
description: The Model Context Protocol server a coding agent uses to list steps, check oaths for problems, and rename a step without losing a sentence.
draft: true
---

`varar mcp` is a [Model Context Protocol](https://modelcontextprotocol.io)
server for coding agents. It runs over stdio, from the project root, and gives an
agent the same engine as the [language server](/reference/editor-support/): it
reads step definitions statically, in every language, and runs no tests.

```bash
npx -y @varar/cli mcp
```

Configure your agent to start that command in the project directory. It needs
Node.js, but the project can be in any language.

## Tools

Every tool re-reads the workspace first, so it sees edits made since the
previous call. Paths are relative to the project root; lines and columns are
1-based.

| Tool | Arguments | Returns |
| --- | --- | --- |
| `list_steps` | — | Every step definition: `expression`, `kind` (`stimulus` or `sensor`), `file`, `line`, and `uses`, the number of sentences it matches. |
| `diagnostics` | `path` (optional) | What the editor would underline: `drift`, `ambiguous-match`, broken references, `near-miss`. Each has `path`, `line`, `col`, `severity`, `code` and `message`. |
| `plan_rename` | `from`, `to` | The edits a rename would make: the expression, and every sentence it matches. Writes nothing. |
| `rename_step` | `from`, `to` | Makes those edits, and lists the files written. |
| `accept_drift` | `path` | Records the oath's paragraphs that stopped being examples as prose in `varar.lock`. For deliberate drift only. |

`plan_rename` and `rename_step` refuse the same renames as
[`varar rename`](/reference/rename/#what-it-refuses), and change nothing. A
refusal comes back as a tool result with `isError: true` and the reason, so
the agent can act on it.
