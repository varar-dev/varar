# Init contract

`init` sets Varar up in a project that does not have it yet: the config, a
first oath and its steps, and whatever the project's test framework needs to
run them. There is one planner, in TypeScript
(`typescript/packages/server/src/init/`), reached through the MCP server and the
editor. It has a **target** per test-framework combination, named after the
sample project in `examples/` that shows the setup working.

Two things pin it.

## The cases: what init writes

```
conformance/init/cases/<case>/
  case.json     { "target": "ruby-rspec" }   omit the target to have it detected
  before/       the project as init finds it
  after/        the project once init has run
  report.txt    what init says it did, and the commands to run next
```

Planning is a pure function of the project's files, so each case is a tree in
and a tree out. Every target has a `<target>-fresh` case, and a case for each
edit it makes to a file the project already has: one where the file has a
shape init recognises, and one where it does not and is left alone with the
snippet to add by hand.

Regenerate `after/` and `report.txt` from the planner, then read the diff:

```
cd typescript
VARAR_UPDATE_GOLDENS=1 pnpm vitest run packages/server/tests/init-corpus.test.ts
```

The same test checks that running init on its own output changes nothing.

## The smoke run: that what it writes runs

```
conformance/init/smoke.sh examples/ruby-rspec    # one target
conformance/init/smoke.sh --all                  # every target
```

A case can be a faithful record of a setup that runs nothing. So for each
target, `smoke.sh` takes the sample project back to how it was before Varar,
runs init on it, and runs the project's real test command:

| Check | Asserts |
| --- | --- |
| `init-completes` | init plans the target and leaves no step for a person to do by hand |
| `scaffold-runs` | the suite passes, and the run records the first oath's example in `varar.lock` |
| `scaffold-gates-drift` | with a paragraph in the baseline that matches no step, the suite fails, naming drift |

"Before Varar" is the sample minus the paths its entry in `projects.json`
lists under `strip`, plus the files in `bare/<target>/` when there are any
(a config for init to edit, say). The dependency on Varar stays in the
manifest, because the samples resolve it from this repository; adding it to a
manifest is pinned by the cases.

`projects.json` also lists, under `same`, the files init creates that must be
byte-identical to the sample's. The sample is what CI proves to work, so a
template that drifts from it fails the corpus test.

Every project in `conformance/adapter/projects.json` must be a target here, or
be listed under `without` with the reason. A new port that forgets init fails
the first smoke run.
