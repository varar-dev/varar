# @varar/server

The authoring engine for Varar oaths, behind two executables:

- `varar-lsp` — the Language Server Protocol server: diagnostics, semantic
  tokens, and rename support for `.md` oaths and their step definitions.
  Consumed by editor extensions such as the Varar VS Code extension.
- `varar-mcp` — a Model Context Protocol server over stdio, which gives a
  coding agent the same engine as tools: list the steps, report diagnostics,
  rename a step, accept drift, add an example to a group.

```bash
npx -y -p @varar/server varar-lsp --stdio
npx -y -p @varar/server varar-mcp --root /path/to/project
```

Both read step definitions statically, in every Varar language. See
[Editor support](https://varar.dev/reference/editor-support/) and the
[MCP server reference](https://varar.dev/reference/mcp/).
