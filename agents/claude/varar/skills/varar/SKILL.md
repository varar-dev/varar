---
name: varar
description: Write, edit, rename and run Varar oaths — Markdown documents whose sentences run as tests against the code (varar.dev). Use whenever a project has a varar.config.json, step-definition files calling stimulus()/sensor(), or .md files under a varar/ directory; whenever the user mentions Varar, oaths, stimuli, sensors, living documentation, executable specifications or drift; before adding a feature to such a project, since the oath is written first; and when renaming a step expression, when an example mysteriously stops running or splits in two, or when a drift diagnostic fails a build.
---

# Varar oaths

An oath is a promise about the system, written as a Markdown document and kept
by its examples. A sentence that matches a step expression runs; a sentence
that doesn't is prose. Adjacent paragraphs that run form an example, which
passes or fails. The oath is kept when every example in it passes, and broken
when one fails. "Oath" always means the whole document, never one example, and
"test" means what the test framework runs: one per example. The document is the
specification, the test and the documentation at once, so it has to read like
something a person wants to read, not a test script wearing a hat. Its reader,
a person or an agent, should be able to predict what the system does from it.
Write for that reader, not for the test runner.

## House style comes first

This skill holds the **mechanics**: facts about how Varar behaves. Matters of
**taste** — how sentences are phrased, how long expressions are, how tables are
shaped, where oaths live, how examples are named — belong to the project.

Before writing or reviewing an oath, look for a `## Varar style` section in the
project's `AGENTS.md` or `CLAUDE.md` (and any oath-writing guidance near it).
Where it disagrees with a style suggestion below, **the project wins**. It can
never change the mechanics: those are how the tool works.

## Tools: use them, don't hand-edit

If the `varar` MCP tools are available, use them:

| Need | MCP tool |
| --- | --- |
| Set Varar up in a project that has no `varar.config.json` | `init` |
| Which steps exist, and how often each is used | `list_steps` |
| What's wrong across the oaths and steps (drift, ambiguity, broken references, near misses, examples with no sensor, steps no sentence uses) | `diagnostics` |
| Which paragraphs run and which are only prose | `list_prose` |
| A step definition drafted for a sentence | `draft_step` |
| Preview a rename | `plan_rename` |
| Rename a step and every sentence it matches | `rename_step` |
| Accept deliberate drift for one oath | `accept_drift` |
| Make an oath say what the software did in the last run | `accept_mismatch` |
| Hold a paragraph to running before its step exists | `add_to_lock` |
| Add an example to a `file` group | `add_to_group` |

If they are not, offer to add the MCP server to the agent's configuration:
`npx -y -p @varar/server varar-mcp` (Node.js required, any project language).
There is no command-line equivalent. Without the tools, run the project's
tests to see drift, accept deliberate drift with the runner's update flag
(below), and after changing an expression by hand, search every oath for the
old wording.

- **Check `list_steps` before writing a step.** Reuse an existing one rather
  than adding a near-duplicate that splits the vocabulary.
- **For a sentence with no step, start from `draft_step`.** It writes the
  definition in the project's step language and template, with the sentence's
  values as parameters. Pass the oath's `path` and the sentence's `line` and it
  guesses the role: a sensor for the last sentence of an example, a stimulus
  otherwise. Pass `role` when you know better. Paste it into a step file and
  fill in the body.
- **Never hand-edit a step expression.** The definition and every sentence that
  matches it must change together, and a missed sentence turns into prose
  without failing anything. Rename refuses, changing nothing, when it can't
  keep every sentence matching. It also refuses when the new expression adds or
  retypes a parameter (each sentence would need a value) and when it would turn
  explanation elsewhere into an example. Then edit by hand, deliberately, and
  check `diagnostics` afterwards.
- **After implementing an oath that was written first, check `list_prose`.**
  A paragraph that never matched a step is prose and fails nothing. Account for
  every paragraph it lists: it is explanation, or it still needs a step. A
  section meant to hold an example that shows `examples: 0` is not done.
  Neither is an example that `diagnostics` reports as `example-without-sensor`:
  its outcome sentence matches no step, so it checks nothing. A project can
  make that fail the run with `"diagnostics": { "example-without-sensor":
  "error" }` in `varar.config.json`.
- **After editing oaths or steps, check diagnostics.** In Claude Code, the
  language server also reports them on `.md` files after each edit.

## How matching works

Hold this one mechanic in mind, because it explains nearly every surprise:
**each sentence is scanned for the step expression as a case-sensitive
substring.** Text around the match is skipped.

**Narration around a step is free.** `Unable to choose, the visitor puts these
shares in the basket:` matches `puts these shares in the basket:`.

**One sentence can run several steps**, every non-overlapping match, left to
right: `Ben checks out the basket, "ben@example.com" completes the payment, and
the process order workflow is done.`

**A sentence can't open with a lowercase expression.** `The visitor checks out`
does not match `the visitor checks out`, and nothing errors: the sentence
quietly becomes prose. Either write the expression verb-first so the document
supplies the subject (`checks out the basket`, written after "The visitor …"),
or give the first word an alternation: `The/the visitor checks out the basket`.
The `near-miss` diagnostic catches the mistake.

**Prose that contains a step's words runs it.** A sentence of explanation that
happens to contain `the payment is captured` becomes an example, with no setup
behind it. Reword the prose.

**Matching runs on the raw text, markup included.** `I withdraw *30*` is not
`I withdraw 30`. A list item's `- ` and a blockquote's `> ` are not part of it.

**Sentences split on `.`, `!`, `?` and hard line breaks**, except inside
backticks or double quotes, in numbers (`3.14`), known abbreviations (`e.g.`)
or before a lowercase letter. A plain line break inside a paragraph is a soft
one: it reads as a space, so an expression may wrap across lines. A hard line
break is a line ending in `\` or two spaces.

## Where an example begins and ends

A paragraph (or list item, or blockquote) with at least one matching sentence
is an example. **Each matching paragraph is its own example**, with fresh state.
Three things end an example wherever they stand: a **heading**, a **thematic
break** (`---`), and a **paragraph that matches no step**.

- An example with several steps is **one paragraph** of several sentences, or
  **one list** (each item a step).
- A matching paragraph **continues** the example only straight after a
  **table**, a **doc string** or a **reference block**, the blocks Markdown
  forces into a block of their own. To start a new example there, put a `---`
  or a heading in between.
- **A prose paragraph in the middle of an example cuts it in two.** The second
  half starts with fresh state and no setup. Keep explanation before or after
  an example, under headings, never in the middle.
- So a step that stops matching doesn't just skip: it splits its example, and
  the half that still passes asserts less than the document claims. That is
  why drift exists (below).

**An oath must hold at least one example.** A file the `docs` globs match in
which no sentence matches a step fails with `oath-without-examples`, in every
test run. Write its steps; or, if it is documentation and no oath, exclude it
in `varar.config.json`. An oath whose paragraphs are only run through
references is exempt.

**An HTML comment is none of these.** It is not prose and not a delimiter, and
it does not change where an example begins or ends.

**Tables and fenced blocks** attach to the paragraph directly above them, and
go to the last step matched in it. End that paragraph with the step that takes
the table.

**A fenced block tagged `error`** marks the example as expected to fail; its
text must appear in the failure message.

**Shared setup is a link.** A paragraph that is *entirely* a Markdown link to an
oath section splices that section's steps in at that point, sharing state:

```markdown
[The market](#the-market)

Ben puts these shares in the basket:
```

It works across files (`./other.md#section`) and renders as an ordinary link on
GitHub. A link with words around it is just a link. The referenced section stops
running on its own. Keep the chain shallow: one level, two at most.

**Tags are HTML comments of `@name` tokens**, invisible when rendered. A tag
comment tags what comes right after it: above the first heading, the whole
oath; above a heading, that section and its subsections; above a paragraph,
that example.

```markdown
<!-- @browser -->
## Borrowing
```

A tag comment above a table, a fence, a `---`, prose or nothing is an error
(`tag-attaches-to-nothing`). So is one above a heading whose section, with its
subsections, has no example: a tagged section must hold at least one. One above
a paragraph that continues the example before it is a warning
(`tag-merges-into-example`): put a `---` above the comment. Tags are not part of an example's key, so adding one is not drift.
Tag only to put examples in a group (below), never as a label for its own sake.

## Writing an oath

- **Decide whether it deserves an oath.** An oath is for behaviour a reader
  couldn't predict without it: a decision, a rule, a limit. Exhaustive cases
  and internal invariants belong in ordinary unit tests.
- **Express intent.** Say *why* the system behaves as it does, and fill in what
  reading the code can't tell you. An example that restates the code adds
  nothing a reader needs.
- **An oath is about the system, never about itself.** No file names, test
  names or code symbols, and no "what this oath doesn't cover". Those belong in
  design notes or the backlog.
- **Write the oath first.** It is the contract. Write or change it before
  touching production code. When it disagrees with the implementation, raise the
  disagreement; never edit the oath until it passes. An oath edited to match the
  code has stopped being a specification.
- **A rule is a person's to decide.** When writing the oath raises a question
  about what the system *should* do (an edge the request did not cover, two
  plausible rules), ask. Do not pick one and write it down as if it had been
  decided. If the user says the rule is someone else's, leave that example out
  and report the open question with that person's name.
- **Show the oath before building on it.** Once the oath says something new,
  show the user what it now claims, in a few lines, before the implementation
  grows on top of it. A wrong rule is cheapest to catch there. When the code
  came first (a prototype, a spike), use the `varar-analyze` skill before it is
  kept.
- **Report what the oaths now claim.** When the work is done, lead the summary
  with the rules that were added, changed or removed, ahead of the code. That
  is the part a reviewer who did not write it can read in full.
- **No Given/When/Then.** Steps are classified by what they do: a **stimulus**
  changes state (setup and action alike), a **sensor** observes it. The keywords
  were Gherkin scaffolding, and they read as noise.
- **Sensors state, they don't demand:** `the balance is {int}`, not `the balance
  should be {int}`.
- **Expressions are lowercase fragments a sentence is built around,** long
  enough to be unmistakable. `checks out the basket` is safe; a bare `checks
  out` will match prose somewhere.
- **Every table column is a claim that it matters.** A column with the same value
  in every row of every example is noise: give it a default in the step and take
  it off the page.
- **Once the oath is kept, prune unit tests it duplicates.** A unit test with the
  same inputs and outcome as an example is now redundant. Keep the ones that
  cover what the oath deliberately leaves out.

## Writing steps

A step translates a sentence into a call on the domain code and returns what it
saw. **Logic belongs in the code under test**, not in the step, or the oath
verifies the test suite instead of the system.

**No conditionals in stimuli or sensors.** A step maps words to calls. An `if`,
a `? :` or a lookup that asks "which kind of example is this?" means two rules
share one step, and its parameters mean different things in different examples.
Split it into two steps, each with plain wording.

Read the project's existing step files first and follow them. In TypeScript:

```ts
import { steps } from '@varar/varar'

const { stimulus, sensor } = steps(() => ({ account: new Account() }))

stimulus('I deposit {int}', (state, amount) => state.account.deposit(amount))
sensor('the balance is {int}', (state) => state.account.balance)
```

Each example gets fresh state from the factory. Every port has the same two
roles bound to a per-example state; its example project at
https://github.com/varar-dev/varar-examples shows the spelling.

**What the state acquires, it releases, the language's own way.** A factory
that opens a server, a page or a connection registers it as it acquires it,
and Varar releases it when the example ends, pass or fail, last first. In
TypeScript the factory receives a run context; hand the resource to `use`,
and give it `Symbol.asyncDispose` (or `Symbol.dispose`):

```ts
const { stimulus, sensor } = steps(async ({ use }) => ({
  library: use(await openDriver()),
}))
```

Other ports use their own protocol (`AutoCloseable`, `IDisposable`, `Drop`, a
Python generator, `use` with a block). There are no before/after hooks: use
the test runner's own for the whole run. Reference:
https://varar.dev/reference/stimuli/#releasing-what-the-state-acquired

**A sensor returns what it observed, and Varar compares it** with what the
document says, failing on the exact span. Its *slots* are its parameters in
order, then a trailing table or doc string:

- **no slots:** return nothing (throw to fail);
- **one slot:** return that value, bare;
- **two or more:** return an array with one element per slot.

With one slot or more, returning nothing is an error: a typo'd property must
not pass while checking nothing. A whole table can be returned as rows of
arrays (every column) or of records (only the columns returned). Reference:
https://varar.dev/reference/sensors/

## A mismatch

A failing sensor says the oath and the software disagree. Decide which one is
right before touching either.

- **The software is wrong:** fix the software. Never accept a mismatch to get
  a run green.
- **The oath is out of date** (the person changed the behaviour on purpose, or
  an image was redrawn): call `accept_mismatch` for the oath after the run.
  It rewrites the mismatched cells and copies produced images over the ones
  the oath points at, and answers what it changed and what it skipped. Tell
  the person what changed, then run the tests again: an example stops at its
  first failing step.

## Drift

`varar.lock` records which paragraphs were examples. **Commit it.** When one
stops matching, the run fails with `drift` instead of letting an example decay into
documentation.

- **Written ahead** (an oath whose steps don't exist yet): for each paragraph
  that is meant to run, call `add_to_lock`. It is drift from then on, so the
  run fails until a step matches it and no paragraph stays prose unnoticed.
  Leave paragraphs of explanation alone.
- **Accidental** (a step renamed, a sentence capitalised): fix the sentence. Don't
  accept the drift.
- **Deliberate** (setup moved into a referenced section, a claim removed on
  purpose): accept it, with `accept_drift` or by re-running with
  `VARAR_UPDATE=1` (pytest: `--varar-update`; JUnit/Kotest:
  `-Dvarar.update=true`), and commit `varar.lock`.

A run that records the baseline names any paragraph that *became* an example:
read those lines, since explanation may have been captured by a new expression.

If `VARAR_UPDATE=1` seems to do nothing, the variable isn't reaching the test
process. Sandboxed runners (the Cloudflare Workers vitest pool, for instance)
need it passed through the test config.

## Running

Oaths run through the project's own test runner (`npx vitest run`, `pytest`,
`mvn test`, `go test`, …). There is no separate Varar run command. A failure
points at the cell or span in the Markdown that was wrong, so read the document,
not the stack trace.

**Groups filter a run.** `varar.config.json` may declare `groups`, each with one
selector: `glob` (oath paths), `file` (a selection file of `varar.lock` lines)
or `tag`. `VARAR_GROUP=<name>` runs only that group's examples and reports the
rest as **skipped**, not passed. An undeclared group, or a selection file line
that selects nothing, fails the run. The state factory receives the group on
its run context (`group`), which is how one switch picks the driver a level
runs against. Drift and diagnostics still cover every example. A group run's
results go to `.varar/<group>/`. Reference:
https://varar.dev/reference/configuration/#groups

More: https://varar.dev/reference/examples/
