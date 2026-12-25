---
title: MCP server
description: The Model Context Protocol server a coding agent uses to list steps, check oaths for problems, and rename a step without losing a sentence.
---

`varar-mcp` is a [Model Context Protocol](https://modelcontextprotocol.io)
server for coding agents. It ships in the `@varar/server` package, beside the
language server. It runs over stdio, from the project root, and gives an
agent the same engine as the [language server](/reference/editor-support/): it
reads step definitions statically, in every language, and runs no tests.

```bash
npx -y -p @varar/server varar-mcp
```

Configure your agent to start that command in the project directory. Where the
agent starts servers elsewhere, pass the project with `--root <dir>`. Without
`--root`, the server uses `CLAUDE_PROJECT_DIR` when it is set, else its working
directory. It needs Node.js, but the project can be in any language.

## Tools

Every tool re-reads the workspace first, so it sees edits made since the
previous call. Paths are relative to the project root; lines and columns are
1-based.

| Tool | Arguments | Returns |
| --- | --- | --- |
| `list_steps` | — | Every step definition: `expression`, `kind` (`stimulus` or `sensor`), `file`, `line`, and `uses`, the number of sentences it matches. |
| `diagnostics` | `path` (optional) | What the editor would underline: every [diagnostic code](/reference/diagnostics/), such as `drift`, `ambiguous-match`, broken references and `near-miss`. Each has `path`, `line`, `col`, `severity`, `code` and `message`. |
| `list_prose` | `path` (optional) | What each oath runs and what it only says. Per oath: `path`, `examples`, and its `sections`, each with its `headings`, its own `examples` count, and `prose`: the `line` and `text` of every paragraph that matches no step. A paragraph that a reference runs elsewhere is not prose. |
| `plan_rename` | `from`, `to` | The edits a rename would make: the expression, and every sentence it matches. Writes nothing. |
| `rename_step` | `from`, `to` | Makes those edits, and lists the files written. |
| `accept_drift` | `path` | Records the oath's paragraphs that stopped being examples as prose in `varar.lock`. For deliberate drift only. |
| `add_to_group` | `group`, `path`, `line`? | Adds the example at `line`, or with no line the whole oath, to a [`file` group](/reference/configuration/#select-file)'s selection file. Refuses a group of another kind. |

`plan_rename` and `rename_step` refuse
[some renames](/reference/rename/#what-it-refuses), and change nothing. A
refusal comes back as a tool result with `isError: true` and the reason, so
the agent can act on it.

## Version check

When the server starts it asks the npm registry for the newest `@varar/server`. If
one is out, the first tool result after that carries a second text block that
says so and how to update. It appears once per session, and a tool call never
waits for it.

The request is a plain `GET` for a public document and sends nothing about your
project. It is skipped when `CI` is set. To turn it off, set
`VARAR_NO_VERSION_CHECK=1` in the server's environment.
