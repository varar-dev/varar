---
pagefind: false
banner:
  content: This page is from the old docs. It is being replaced.
title: Drive a feature with Varar and an agent
description: The per-feature loop — talk in customer language, let the agent specify, then iterate on the oath, not the code.
---

This guide shows you the working loop for building one feature with an AI agent
once Varar is wired into its instructions (see
[Wire Varar into your AI agent's instructions](/old/how-to/agent-instructions/)).

## 1. Brief the agent in customer language

Describe the behaviour as if briefing someone non-technical. Name the actor,
the trigger, the precondition, and the observable outcome — not the
implementation:

> "When a user submits a booking with an empty name, the form should refuse it
> and show a message that says the name is required."

## 2. Let the agent write the oath — and read it

A correctly instructed agent will create or extend a `*.md` file with a
concrete example matching your description. **Read it before letting the agent
continue.** The oath is the one artefact you must understand fully; the
production code can be regenerated, the oath cannot.

If the oath doesn't say what you meant, push back now. "The oath doesn't cover
a whitespace-only name" is a much cheaper conversation than "the code is wrong
in production".

## 3. Let the agent run Varar and implement

The agent runs the suite, sees the new example fail, and implements. You don't
need to watch every step — but do watch for:

- The agent **editing the oath** to make a failure go away. Stop it. That
  breaks the contract.
- The agent silently changing *other* oaths that previously passed. Stop it and
  ask why.

## 4. Iterate on the oath, not the code

When the agent shows you a green suite, your review is of the oath, not the
diff. Are there missing examples? Edge cases? Error paths? Add them; let the
agent fill in the implementation. Repeat until the oath is honest and the suite
is green.

## 5. Have a colleague read the oath

Before you merge, ask someone who was not in the conversation with the agent to
read the oath. It is short enough to read in full, which the code usually is
not, and so far its rules have been seen by one person and one agent. Ask them
what is missing rather than whether it looks fine.

Send the questions you could not answer to whoever owns them — a pricing rule
to product, a retention rule to whoever answers for privacy — rather than
letting the agent settle them. See
[Oaths are where a team meets](/old/explanation/where-a-team-meets/).

## 6. Commit when the oath is honest

A commit means: the oath captures what we want, and the suite proves the code
satisfies it. Describe the *behaviour* in the message:

```
feat: refuse bookings with empty or whitespace-only names
```

not the implementation (`feat: add name validator to BookingForm`). The first
survives a refactor; the second doesn't.

## What the tooling catches — and what needs your eyes

You don't have to police everything: the cheap ways an agent can game the suite
fail mechanically (see
[Oaths that can't be theatre](/old/explanation/no-theatre/)):

- **Wrong behaviour.** A sensor returns what the code actually did, and Varar
  compares it against the document — an agent can't make a failing example pass
  by weakening an assertion, because the assertion is the document.
- **A step renamed or deleted** so an example quietly stops matching. That's
  [drift](/old/reference/examples/#drift-detection): the run fails until it's
  explicitly acknowledged, and the acknowledgment rewrites `varar.lock` —
  visible in the diff, not swallowed.

What no mechanism can catch is a change to the oath's *meaning* that still
matches and still passes — the value in the Markdown edited to whatever the
code produced, an example deleted, a new example that claims very little. Every
one of those shows up in two places you review anyway:

- **the oath diff** — read it as "did what we're promising change?", and
- **`varar.lock` changes** — each one is an accepted drift; ask the agent
  why it accepted rather than restored.

That's the division of labour: the tooling guards the link between document and
code; you guard what the document says.

## When the code came first

Sometimes you prototype before anyone can say what the feature should do. That
is a fine way to explore, and it leaves you with code full of decisions nobody
made on purpose. Before the prototype is merged, turn the loop around: have the
agent list the rules the code now follows, confirm or correct each one, and
write the oath from your answers. The `varar-analyze` skill does exactly this
(see [Connect a coding agent](/old/how-to/connect-a-coding-agent/)). Then continue
from step 4.

## When to step in

Signs the loop isn't converging — and in all three cases the oath is the
problem, not the agent:

- The agent rewrites large amounts of unrelated code to pass one example →
  your oath is coupled to internals; rewrite it in higher-level language.
- The agent's step definitions re-implement production logic → steps should
  *exercise* the system, not duplicate it (see
  [Thin steps](/old/explanation/thin-steps/)).
- The suite is green but you can't tell from the oath what the system does →
  the oath is written for the machine, not for a reader.

## Anti-patterns

- **Don't** prompt with "make the tests pass". Prompt with the behaviour; the
  tests are a consequence.
- **Don't** start your review in the code. Read the oath diff first: it tells
  you whether the right thing was specified, and where the code deserves a
  close read. It doesn't replace reading the code — the oath says what the
  system does, not how it is built, and someone besides the agent should know
  both.
- **Don't** run the loop unattended on risky surface area. The agent satisfies
  what you *said*, not what you *meant*.
