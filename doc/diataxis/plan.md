# Varar Documentation Restart Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use diataxis:subagent-driven-development (recommended) or diataxis:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Hard rule, overrides the line above where they conflict:** Aslak writes all
> page content by hand. Agents build the scaffolding only: move files, add
> redirects, edit the sidebar, create placeholder pages. A placeholder holds
> frontmatter and the bullet list from this plan, nothing else. No agent writes
> prose into a page under `src/content/docs/` outside `old/`.

All website paths below are relative to `typescript/packages/website/`.

---

## Project Summary

- **Purpose.** Varar runs the examples in Markdown documents as tests. A
  sentence that matches a step expression runs; the rest is prose. If the code
  does something else than the document says, the build fails. The result is
  documentation that cannot go stale.
- **Users.** Developers (increasingly working through coding agents), the
  agents themselves, and non-developers who read and co-write the documents.
- **Core concepts.** Oath (one Markdown document), example (the unit that
  runs), step, stimulus (pushes into the system), sensor (reads out; its return
  value is compared with the document), kept/broken, drift (`varar.lock`),
  parameter types, groups.
- **Core workflow.** Write an oath, bind its sentences with steps, run it with
  the project's own test framework, see failures anchored to the sentence,
  keep both in step from then on.
- **Entry points.** A test-framework adapter per language (nine languages,
  fifteen example projects), `varar.config.json`, the VS Code extension and
  language server (`varar-lsp`), the MCP server (`varar-mcp`), the agent plugin
  and skills (`agents/`), the in-browser editor on varar.dev.
- **Extensibility.** Custom parameter types, groups, run results
  (`.varar/<oath>.json`) for other tools, new language ports behind the
  conformance suite.

## System Architecture Summary

One pure core (parse, match, plan, compare) used two ways: statically for
authoring tools, and at run time inside each language's test framework.

```mermaid
graph LR
  subgraph Author
    H[Human] --> MD[Oath .md]
    AG[Coding agent] --> MD
    H --> ST[Step files]
    AG --> ST
  end
  CFG[varar.config.json] --> CORE
  MD --> CORE[Core: parse, match, plan]
  ST -->|tree-sitter, not executed| CORE
  CORE --> LSP[Language server / VS Code]
  CORE --> MCP[MCP server]
  LSP --> H
  MCP --> AG
  subgraph Run
    CORE --> AD[Test-framework adapter]
    ST -->|executed| AD
    AD --> SUT[System under test]
    AD --> RES[.varar results + varar.lock]
  end
  RES --> LSP
  AD -->|pass / fail at the sentence| H
  AD -->|pass / fail at the sentence| AG
```

## Toolchain Detection

- **Docs site.** Astro + Starlight in `typescript/packages/website`. Pages are
  `.md`/`.mdx` in `src/content/docs/`. Sidebar and redirects are in
  `astro.config.mjs`. `starlight-llms-txt` generates `/llms.txt`.
- **Front page.** `src/pages/index.astro`, outside Starlight.
- **Components.** `Editor`, `File`, `LangSelect`, `LangCommand`,
  `LangConfigure`, `LangPrerequisites`, `Version`; languages come from the
  repo-root `languages.json`.
- **Deploy.** Every push to `main` deploys to https://varar.dev. `draft: true`
  hides a page from production.
- **Build check.** `pnpm --filter @varar/website build` from `typescript/`.
- **Gates that read the docs.**
  `packages/language/tests/language-coverage.test.ts` walks every file under
  `src/content/docs/` (including `old/`): a prose block naming three or more
  languages must name all of them.
- **Unbuilt material.** `drafts/` (15 earlier drafts) is not part of the site.

## Existing Documentation

33 pages, about 37,000 words, mostly agent-written.

| File | Purpose | Classification |
|---|---|---|
| `tutorials/try-varar.mdx` | Break and mend an oath in the browser | Tutorial |
| `tutorials/get-started.mdx` | Install and run a first oath locally | Tutorial |
| `tutorials/first-oath.mdx` | Write an oath from a blank file | Tutorial |
| `how-to/tables-and-doc-strings.mdx` | Compare tables and doc strings | How-to |
| `how-to/run-with-vitest.md` | Wire the vitest plugin | How-to |
| `how-to/run-oaths-at-several-levels.md` | One oath against domain, API, browser | How-to |
| `how-to/agent-instructions.md` | Add Varar to the agent's instruction file | How-to |
| `how-to/drive-a-feature-with-an-agent.md` | The per-feature loop with an agent | Mixed (how-to + explanation) |
| `how-to/connect-a-coding-agent.md` | Install skills, MCP, LSP for an agent | How-to |
| `how-to/share-setup-between-examples.md` (draft) | Reuse setup through links | How-to |
| `how-to/test-flutter-widgets.md` (draft) | Oaths under `flutter test` | How-to |
| `reference/glossary.md` | Word meanings | Reference |
| `reference/examples.mdx` | Markdown rules for examples, drift | Mixed (reference + explanation), 5,000 words |
| `reference/configuration.md` | `varar.config.json` keys | Reference |
| `reference/stimuli.mdx` | Stimulus contract and state | Mixed (reference + how-to) |
| `reference/sensors.mdx` | Sensor return contract | Mixed (reference + explanation) |
| `reference/custom-parameters.mdx` | Parameter types | Reference |
| `reference/editor-support.mdx` | VS Code extension and language server | Mixed (reference + how-to) |
| `reference/run-results.mdx` | `.varar/*.json` and `varar.lock` format | Reference |
| `reference/diagnostics.md` | Diagnostic codes | Reference |
| `reference/rename.md` | Renaming a step | Mixed (reference + explanation) |
| `reference/mcp.md` | MCP tools | Reference |
| `reference/example-projects.mdx` | List of sample projects | Reference |
| `explanation/varar-overview.md` | Cells: input and output | Explanation |
| `explanation/oaths.md` | Why the word "oath" | Explanation |
| `explanation/test-anatomy.md` | Context, action, outcome | Explanation |
| `explanation/thin-steps.md` | Stub (`TODO`) | Explanation |
| `explanation/one-oath-many-levels.md` | Drivers and adaptors | Explanation |
| `explanation/markup-is-yours.md` | Why Varar never edits inline text | Explanation |
| `explanation/no-theatre.md` | Oaths that check nothing | Explanation |
| `explanation/where-a-team-meets.md` | Oaths as a team artefact | Explanation |
| `explanation/varar-for-cucumber-users.md` | Comparison with Cucumber | Explanation |
| `explanation/reuse.md` (draft) | Why reuse is a link | Explanation |

Structural problems:

- **No page says why.** Nothing answers "why would I want this" for a reader
  who has never heard of BDD (issue #125). The front page pitches trustworthy
  docs; the docs then talk about tests.
- **Reference is bloated and mixed.** `examples`, `sensors` and `stimuli` are
  11,000 words together and argue design decisions in between the facts.
- **Three tutorials overlap.** `get-started` and `first-oath` teach the same
  thing from two starting points.
- **Agent setup is split** over three how-to pages and one reference page.
- **Explanation is ten essays with no order**, several on advanced topics
  before the basic model is explained.
- **Nothing for the non-developer reader.**
- **Tone.** Reads as agent-written (issue #125).

## Documentation Architecture

### Vision

For developers who work with coding agents, and for the non-developers on
their team. Most have never heard of BDD and distrust Agile vocabulary.

They need to understand one thing: code shows what a system does, never why;
documentation says why but goes stale; Varar makes documentation that cannot
go stale, so people and agents can trust it. Tests are the mechanism, not the
pitch.

They need to accomplish: try it in two minutes, get one kept oath in their own
project, hook up their agent, and work oath-first from then on.

Notes for the author, from issue #125 and the two HN threads:

- Lead with: docs that stay true, intent, why, examples, plain English, one
  source of truth, "your existing test runner".
- Do not lead with: BDD, Agile, Gherkin, Cucumber, spec-driven development,
  living documentation. Mention them only where a comparison helps.
- Objections worth answering somewhere: "I write everything twice", "regex
  glue code", "the business never reads it", "just add a comment", "it is one
  more layer to maintain", "docs drift anyway".

### Top-level navigation

| Section (sidebar label) | Directory | Purpose | Contains | Excludes |
|---|---|---|---|---|
| Home | `src/pages/index.astro` | The pitch, and the way in | One claim, one example, links to Why and Try | Instructions |
| Start here | `tutorials/` | First success, by doing | Two lessons in the browser, read in order | Options, background, completeness |
| Guides | `how-to/` | Get a specific job done | Steps for a reader who already has Varar running | Teaching, rationale |
| Reference | `reference/` | Look up facts | Rules, keys, contracts, word meanings | Opinions, walkthroughs |
| Why Varar | `explanation/` | Understanding | The problem, the model, design reasons | Steps to follow |
| Old docs | `old/` | Temporary: the previous site, for the author | The 33 old pages, unchanged | New writing |

No Contributing, Architecture or Troubleshooting sections on the website.

### Learning architecture

1. Home: the claim in one screen.
2. *Why Varar* (explanation): three minutes, no code to write.
3. *Try Varar in your browser* (tutorial 1): break an oath, mend it. First win,
   nothing installed.
4. *Write your first steps* (tutorial 2): still in the browser. A sentence
   becomes an example when a step matches it; one stimulus, one sensor.
5. *Add Varar to your project* (guide): a kept oath in the reader's own
   project, usually set up by their coding agent, failing on purpose once.
6. *How Varar works* (explanation): the model behind what they just did.
7. From there: Guides for jobs, Reference for lookup.

Installing is a guide, not a tutorial: it branches by language and test
framework, and the agent's `varar-setup` skill does most of it. Tutorials
stay in the browser, where every reader takes the same path.

Each concept gets a first encounter in a tutorial only if the reader has to
feel it once (stimulus, sensor, a returned value compared with the sentence).
Techniques a competent reader reaches for with a goal in mind (whole tables,
single rows, custom parameters) are guides backed by reference.

Tutorials link out to reference instead of explaining options. The
non-developer path is 1, 2, 3, then the guide *Read and change an oath without
writing code*.

### Task architecture

| Task group | User goal | Guides | Related reference | Related explanation |
|---|---|---|---|---|
| Working with an agent | Have the agent set Varar up, write oaths well, and build features oath-first | Add Varar to your project; Connect your coding agent; Build a feature oath-first | Editor and agent tools; Configuration | Why Varar |
| Working as a team | Let people who do not code read, question and change the rules | Read and change an oath without writing code | Oaths and examples; Glossary | Why Varar |
| Keeping an oath true | Update the oath when the software is right and the oath is out of date | Accept a mismatch | Editor and agent tools; Steps (`format`) | How Varar works |
| Checking what is not text | Have an oath hold an image the software must reproduce | Compare images | Images; Steps (slots) | How Varar works |

Later groups (not in the first version): checking tables, running at several
levels, sharing setup, Flutter.

### Conceptual architecture

Two ideas, in this order:

1. **The problem.** Code cannot tell you why. Something left out on purpose
   looks like a bug. Docs know why but drift. Agents read both and guess.
2. **The model.** A document whose sentences are bound to code. Stimuli push
   in, sensors read out, the document holds the expected value. It runs in the
   test framework you already have. Drift detection stops an example from
   quietly ceasing to run.

Later: comparison with Cucumber/Gherkin ("why not Gherkin?", asked in #125),
running one oath at several levels, why reuse is a link.

### Reference architecture

Mirrors what a user touches:

- the Markdown document (what is an example, drift) → *Oaths and examples*
- the step API (stimulus, sensor, state, parameter types) → *Steps*
- image blocks and comparators → *Images*
- the config file → *varar.config.json*
- the tools (VS Code, language server, MCP, diagnostics) → *Editor and agent tools*
- the vocabulary → *Glossary*

Later: run-results format, diagnostic codes, example projects, as separate pages.

### Contributor and developer architecture

Unchanged and off the website: `CONTRIBUTING.md`, `CLAUDE.md`,
`doc/ARCHITECTURE.md`, `doc/RELEASING.md`, `doc/adr/`. One fix: the website
package's `README.md` is still the Starlight starter text.

### Proposed architecture against the existing docs

- **Reused slugs** (so links in code, lock files and skills keep working):
  `tutorials/try-varar`,
  `how-to/connect-a-coding-agent`, `reference/examples`,
  `reference/configuration`, `reference/editor-support`, `reference/glossary`.
- **Merged:** `get-started` + `run-with-vitest` → *Add Varar to your project*
  (a guide; the old address redirects). `first-oath` → *Write your first
  steps*. `stimuli` + `sensors` + `custom-parameters` → *Steps*.
  `agent-instructions` + `connect-a-coding-agent` → *Connect your coding
  agent*. `editor-support` + `mcp` + `diagnostics` + `rename` → *Editor and
  agent tools*.
- **Split:** `reference/examples` loses its argument sections to *How Varar
  works*.
- **Removed from the first version**, reachable under `/old/`: everything else.
- **Missing today, new:** *Why Varar*, *How Varar works*, *Read and change an
  oath without writing code*.
- **Constraint.** Every `varar.lock` written by every port carries
  `https://varar.dev/reference/examples/#drift-detection`. That URL and anchor
  must keep working: the new page needs a `## Drift detection` heading from
  day one.

## Documentation Plan

### Hierarchy

```text
Home                                   (src/pages/index.astro, exists)
Start here
  - Try Varar in your browser          tutorials/try-varar
  - Write your first steps             tutorials/first-steps
Guides
  - Add Varar to your project          how-to/add-varar-to-your-project
  - Connect your coding agent          how-to/connect-a-coding-agent
  - Build a feature oath-first         how-to/build-a-feature-oath-first
  - Read and change an oath without writing code
                                       how-to/change-an-oath-without-code
  - Accept a mismatch (draft)          how-to/accept-a-mismatch
  - Compare images (draft)             how-to/compare-images
Reference
  - Oaths and examples                 reference/examples
  - Steps                              reference/steps
  - Images (draft)                     reference/images
  - varar.config.json                  reference/configuration
  - Editor and agent tools             reference/editor-support
  - Glossary                           reference/glossary
Why Varar
  - Why Varar                          explanation/why-varar
  - How Varar works                    explanation/how-varar-works
Old docs (collapsed, temporary)        old/**
```

Sixteen pages, three of them drafts until their feature is released. Backlog, each added only when written: *Varar for Cucumber
users*, *Check a table*, *Run the same oaths at several levels*, *Run results*,
*Diagnostics*, *MCP server*, *Example projects*.

### Documents

Every entry: Priority Required, Status New (written by hand; the old sources
are listed only as places to look up facts). Files are under
`src/content/docs/`.

**1. Try Varar in your browser**
- File: `tutorials/try-varar.mdx` · Tutorial
- Purpose: a first win in two minutes with nothing installed.
- Contents: an oath in the in-page `<Editor>`; change a value and watch it
  break; read the failure at the sentence; mend it; one line on what happened.
- Depends on: none. Next: Write your first steps; Why Varar.
- Old source: `old/tutorials/try-varar`.

**2. Write your first steps**
- File: `tutorials/first-steps.md` · Tutorial
- Purpose: see how a sentence in an oath comes to run code, with nothing installed.
- Contents: the Deep Thought oath in the in-page `<Editor>` with the pair;
  the sentence about 42 has `<!-- @todo -->` over it and the steps file is
  empty, so the oath starts broken (issue #220); generate a sensor from the
  sentence (the language server's "generate step" action, which the in-page
  editor also has) and make it return 42; change the number and see the oath
  broken; one line on what happened. Stimuli after that.
- Depends on: 1. Next: Add Varar to your project; How Varar works; Steps.
- Old source: `old/tutorials/first-oath`.

**2a. Add Varar to your project**
- File: `how-to/add-varar-to-your-project.md` · How-to
- Purpose: one kept oath in the reader's own project, language and test framework.
- Contents: with a coding agent (connect it, ask it to set Varar up, what it
  does); by hand: prerequisites (`<LangPrerequisites>`), install,
  `varar.config.json`; run with the reader's test framework; break an oath on
  purpose to check; commit `varar.lock`.
- Depends on: none. Next: Build a feature oath-first.
- Old source: `old/tutorials/get-started`, `old/how-to/run-with-vitest`.
- `/tutorials/get-started/` redirects here (released READMEs link to it).

**3. Connect your coding agent**
- File: `how-to/connect-a-coding-agent.md` · How-to
- Purpose: give an agent the skills, MCP tools and language server, and tell
  it to work oath-first.
- Contents: Claude Code plugin; other agents (`npx skills add`); what to add to
  the agent's instruction file; check it worked.
- Depends on: none. Next: Add Varar to your project; Build a feature oath-first;
  Editor and agent tools.
- Old source: `old/how-to/connect-a-coding-agent`, `old/how-to/agent-instructions`.

**4. Build a feature oath-first**
- File: `how-to/build-a-feature-oath-first.md` · How-to
- Purpose: add a feature by writing the oath, then letting the agent code until it is kept.
- Contents: describe the rule and its reason; write or review the oath; let
  the agent run and implement; change the oath, not the code, when it is
  wrong; what to check by eye before committing.
- Depends on: 3. Next: Read and change an oath without writing code.
- Old source: `old/how-to/drive-a-feature-with-an-agent`.

**5. Read and change an oath without writing code**
- File: `how-to/change-an-oath-without-code.md` · How-to
- Purpose: let a product person, tester or domain expert question and change a rule.
- Contents: where the oaths are; which sentences run and which are prose; how
  to see whether an oath is kept; change a value or add an example; what
  happens next (it breaks, a developer or agent makes it kept); what not to
  touch.
- Depends on: 1. Next: Oaths and examples; Glossary.
- Old source: none.

**6. Oaths and examples**
- File: `reference/examples.mdx` · Reference
- Purpose: the rules that decide what in a Markdown document runs.
- Contents: what is an oath; what is an example, where it begins and ends; how
  a sentence matches; tables and doc strings; headings and names; tags;
  `## Drift detection` (heading text fixed, lock files link to it).
- Depends on: none. Next: Steps; varar.config.json.
- Old source: `old/reference/examples`.

**7. Steps**
- File: `reference/steps.mdx` · Reference
- Purpose: the contract of the code behind a sentence, in every language.
- Contents: stimulus; sensor and what it must return (slots); state per
  example, and releasing it; tables and doc strings as arguments; parameter
  types, built-in and custom; errors.
- Depends on: 6. Next: Editor and agent tools.
- Old source: `old/reference/stimuli`, `old/reference/sensors`,
  `old/reference/custom-parameters`.

**8. varar.config.json**
- File: `reference/configuration.md` · Reference
- Purpose: every key of the config file.
- Contents: `docs`; `steps`; `snippets`; `groups`; `diagnostics`; `$schema`.
- Old source: `old/reference/configuration`.

**9. Editor and agent tools**
- File: `reference/editor-support.mdx` · Reference
- Purpose: what the VS Code extension, the language server and the MCP server do.
- Contents: `## Install` (heading text fixed, the front page links to it);
  editor features; using the language server in other editors; MCP tools;
  diagnostic codes; renaming a step.
- Old source: `old/reference/editor-support`, `old/reference/mcp`,
  `old/reference/diagnostics`, `old/reference/rename`.

**10. Glossary**
- File: `reference/glossary.md` · Reference
- Purpose: one meaning per word.
- Contents: oath; kept/broken; example; step; stimulus; sensor; paragraph;
  sentence; prose; drift; words Varar avoids. Keep in step with the
  Terminology list in `CLAUDE.md`.
- Old source: `old/reference/glossary`.

**11. Why Varar**
- File: `explanation/why-varar.md` · Explanation
- Purpose: answer issue #125, "explain why", for someone who has never heard of BDD.
- Contents: code shows what, never why (the bug that is not a bug); docs know
  why but go stale; what an agent does first in a codebase, and what it
  guesses; a paragraph that explains and runs; what you get: docs that people
  and agents can trust; "just add a comment" and the other objections.
- Depends on: none. Next: Try Varar in your browser.
- Old source: issue #125 comments; video episodes 1–3 and 7;
  `old/explanation/where-a-team-meets`, `old/explanation/no-theatre`.

**12. How Varar works**
- File: `explanation/how-varar-works.md` · Explanation
- Purpose: the model behind the tutorials.
- Contents: sentences bound to code, the rest is prose; stimuli push in,
  sensors read out; the document is the assertion; it runs in your own test
  framework; why an example cannot quietly stop running (drift); why the code
  behind a sentence stays thin.
- Depends on: 2. Next: Oaths and examples; Steps.
- Old source: video episodes 4, 8, 10; `old/explanation/varar-overview`,
  `old/explanation/test-anatomy`, `old/explanation/oaths`.

**13. Accept a mismatch**
- File: `how-to/accept-a-mismatch.md` · How-to · `draft: true` (ADR 0024, unreleased)
- Purpose: update an oath from the last test run, when the software is right
  and the oath is out of date.
- Contents: when to do it and when to fix the software instead; run the tests
  first; in the editor ("Replace with actual", "Accept the image the run
  produced"); with a coding agent (`accept_mismatch`); run again, one mismatch
  per example per run; review and commit; when nothing is offered.
- Depends on: 2a. Next: Compare images.
- Old source: `old/how-to/accept-a-mismatch`.

**14. Compare images**
- File: `how-to/compare-images.md` · How-to · `draft: true` (ADR 0023, unreleased)
- Purpose: have an oath hold an image the software must reproduce.
- Contents: the image in a paragraph of its own under the sentence; return the
  image from the sensor as its last slot; register a comparator (Varar ships
  none); read a failure; the difference as a picture; accept a changed image;
  start without an image.
- Depends on: 2a. Next: Images; Accept a mismatch.
- Old source: `old/how-to/compare-images`.

**15. Images**
- File: `reference/images.md` · Reference · `draft: true` (ADR 0023, unreleased)
- Purpose: the rules for image blocks and comparators.
- Contents: image blocks (what one is, allowed targets, media types);
  comparators (what one receives and answers); produced files
  (`.varar/artifacts/`) and how the run result names them; failures.
- Depends on: 7. Next: Compare images.
- Old source: `old/reference/images`, `old/reference/run-results`.

The same two features also add bullets to pages 6 (images next to tables and
doc strings), 7 (an image as a sensor's last slot; `format`), 9 (the two
quick fixes; the `accept_mismatch` tool) and 10 (image block, comparator).

### Decisions (2026-12-27)

- **Old pages** are public under `/old/`, bannered, out of search, the sitemap
  and `llms-small.txt`. Breaking old links is accepted: there are no redirects.
- **Running example:** the online pharmacy, as in the video series: it starts
  with returned medicine that is never restocked. Deep Thought may stay for explaining sensors.
- **Interactive editor:** use `<Editor>` where it helps, discreetly: the
  browser tutorial, the sensors section of *Steps*, the non-developer guide.
- **Stimuli and sensors** are sections of *Steps*, not pages of their own.

### Scaffolding

- [x] Old pages moved to `src/content/docs/old/`, internal links repointed,
  `pagefind: false` and a banner on each.
- [x] Twelve placeholders created (title and bullets only).
- [x] Sidebar replaced; old redirects removed; `Old docs` group added.
- [x] Front page links repointed.
- [x] `language-coverage.test.ts` reads `old/reference/example-projects.mdx`.
- [x] Pharmacy example: `returns.md`, `pharmacy` and `returns.steps` in every
  `examples/` project except `typescript-vitest-levels`; `PharmacyEditor.astro`
  shows it, placed on `tutorials/try-varar`.
- [x] 2026-12-30: the pages `main` gained for images (ADR 0023) and accepting
  a mismatch (ADR 0024) moved to `old/`; placeholders 13 to 15 created.
- [ ] Placeholders 13 to 15 are `draft: true`, so the sidebar lists them only
  under `astro dev` (`unreleased()` in `astro.config.mjs`). When the release
  removes `draft: true`, list their slugs in the sidebar directly.
- [ ] Links to varar.dev from outside the website (`agents/` skills, READMEs,
  ADRs) still name old slugs. Fix each when its new page exists.
- [ ] When a page is written, delete its old sources from `old/`. When `old/`
  is empty, remove the sidebar group, the sitemap filter and the llms exclude,
  and move the example-projects check in `language-coverage.test.ts`.
