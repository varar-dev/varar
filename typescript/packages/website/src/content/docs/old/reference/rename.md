---
pagefind: false
banner:
  content: This page is from the old docs. It is being replaced.
title: Rename a step
description: Rename a step expression and every sentence it matches follows — where the rename is available, what it does, and what it refuses.
---

Renaming a step changes its expression and rewrites every sentence that matches
it, so each one still matches afterwards. One engine does it, in two places:

- **In an editor**, as the standard rename command (F2 in VS Code). See
  [Cross-file Rename](/old/reference/editor-support/#cross-file-rename).
- **For a coding agent**, as the MCP tools `plan_rename` and `rename_step`. See
  the [MCP server](/old/reference/mcp/).

It reads step definitions in every Varar language.

## Why not edit the expression by hand

A sentence matches a step only while its words match the expression. Change the
expression by hand, miss one sentence, and that sentence becomes prose. It
doesn't fail: it stops being checked, and the example it belonged to may split
in two. A rename rewrites every sentence so it still matches, or changes
nothing.

## The MCP tools

Both tools take the same two arguments:

| Argument | Meaning |
| --- | --- |
| `from` | The expression exactly as the step definition writes it. |
| `to` | The new expression. |

`plan_rename` writes nothing. `rename_step` writes the files. Both return the
edits, and the files written:

```json
{
  "edits": [
    { "path": "src/varar/airport.steps.ts", "line": 9, "col": 11, "oldText": "I fly from {airport} to {airport}", "newText": "I travel from {airport} to {airport}" },
    { "path": "varar/airport.md", "line": 7, "col": 1, "oldText": "I fly from LHR to JFK", "newText": "I travel from LHR to JFK" }
  ],
  "written": ["src/varar/airport.steps.ts", "varar/airport.md"]
}
```

Paths are relative to the project root. Lines and columns are 1-based. After
`plan_rename`, `written` is empty. Each sentence keeps its own values: `LHR`
and `JFK` stay where they were.

## What it refuses

A refused rename changes no file and gives the reason. From the MCP tools it is
a tool result with `isError: true`.

| The rename… | Why |
| --- | --- |
| uses an expression no step definition has | Nothing to rename. |
| uses an expression two step definitions share | It can't tell which one you mean. Rename it in an editor, where you point at one. |
| **adds a parameter**, or **changes a parameter's type** | Every sentence would need a value only you can give. VS Code prompts for each one. |
| would **also match sentences of explanation** | Those sentences would start running as examples. The error lists them: reword them, or pick different words. In VS Code you can choose to rename anyway. |
| can't rewrite a sentence so that it still matches | An optional or alternation group it can't spell the way that sentence does. |

A rename that **removes a parameter** goes ahead, and drops that value from every
sentence.
