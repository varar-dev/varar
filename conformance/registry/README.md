# Registry conformance corpus

Language-neutral cases for building a registry from what a project's step files
declare. A project has one set of parameter types: a type declared in any step
file is usable in every step file, whatever order the files load in (bundle
`29-shared-parameter-type` pins that through real step files). This corpus pins
what happens when the declarations are wrong, and the exact words each port
says about it.

Each `cases/<name>.json` is one case:

```json
{
  "parameterTypes": [{ "name": "…", "regexp": "…", "sourceFile": "…", "sourceLine": 3 }],
  "steps": [{ "kind": "stimulus", "expression": "…", "sourceFile": "…", "sourceLine": 7 }],
  "comparators": [{ "mediaType": "image/png", "sourceFile": "…", "sourceLine": 2 }],
  "error": null
}
```

Every port's core must implement the same harness rule over `cases/`:

- Build a registry with the port's pure build function, from `parameterTypes`
  (in order, with an identity parse), `comparators` (in order, with a comparator
  that finds no difference; the key is absent in a case that is not about
  them) and then `steps` (in order, with a handler that does nothing).
- If `error` is `null`, the build MUST succeed.
- Otherwise the build MUST fail, and the failure's message MUST equal `error`
  exactly. The error's type is the port's own.

The rules the cases hold:

- Every parameter type is defined before any step is compiled.
- A name declared twice is an error naming both declarations, first then
  second.
- A custom type cannot take the name of a built-in (cucumber-expressions' own,
  or Varar's `emph`). There is one `builtin-name-<name>` case per built-in, so
  a port missing one is caught.
- Every built-in is usable in a step expression with nothing declared
  (`every-builtin-is-usable`).
- A step naming a type nobody declared is an error naming the type, the step
  expression and where the step is defined.
- A step expression defined twice is an error naming both definitions.
- Parameter-type errors are reported before step errors.
- A comparator (ADR 0023) is registered for a media type (`image/png`) or a
  whole type (`image/*`), in lower case; anything else is an error naming the
  key and where it was registered.
- A key registered twice is an error naming both registrations. The exact type
  and its wildcard are two keys.
- Comparator errors are reported after parameter-type errors and before step
  errors.

`regexp` is a bare pattern source, as in the bundles' `registry.json`. Source
files are opaque strings: a port prints them as given, followed by `:` and the
line.
