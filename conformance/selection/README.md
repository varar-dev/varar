# Selection conformance corpus

Language-neutral cases for the pure selectors of ADR 0020: what a group selects
from a project's planned examples, and the exact words of a selection file that
selects nothing.

The selectors live in each port's core and read nothing. The shell resolves a
`glob` selector's globs to oath paths (the way it resolves `docs`), reads a
`file` selector's selection file, and hands both in. These cases start from
that resolved form.

Each `cases/<name>.json` is one case:

```json
{
  "about": "what the case pins, for humans",
  "examples": [{ "oathPath": "varar/library.md", "key": "…", "tags": ["browser"] }],
  "selector": { "select": "glob", "oathPaths": ["varar/library.md"] },
  "selected": ["varar/library.md\t…"],
  "error": null
}
```

`selector` is one of:

- `{ "select": "glob", "oathPaths": [...] }` — the oath paths the globs matched;
- `{ "select": "file", "path": "…", "text": "…" }` — the selection file's path
  (used only in messages) and its text;
- `{ "select": "tag", "tags": [...] }`.

Every port's core must implement the same harness rule over `cases/`:

- Run the port's pure select function on `selector` and `examples`.
- If `error` is `null`, it MUST succeed, and the selected examples, each written
  `oathPath<TAB>key`, MUST equal `selected` — same elements, same order (the
  order of `examples`).
- Otherwise it MUST fail, and the failure's message MUST equal `error` exactly.
  The error's type is the port's own.

The rules the cases hold:

- `glob` selects every example in a matched oath. `tag` selects an example
  carrying at least one of the tags. Selecting nothing is not an error for
  either.
- A selection file has `varar.lock`'s lines without the header:
  `path<TAB>key` selects one example, a path alone a whole oath. Blank lines
  and `#` lines are ignored, `\r` before a line end is dropped, and order and
  duplicates don't matter.
- A selection file line that selects nothing is an error naming the file and
  line. Every such line is reported, one per message line, in file order.
