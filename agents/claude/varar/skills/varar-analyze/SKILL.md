---
name: varar-analyze
description: Find the oaths in code that already exists - survey the code, interview the user about the rules it is meant to follow, and write the oaths from their answers. Use when a project with existing code and tests is about to get its first oaths, when a prototype or spike was built ahead of its specification and is about to be kept, when the user asks what Varar should cover, or straight after varar-setup in a project that is not new.
---

# Find the oaths in code that already exists

A codebase that already works has rules nobody wrote down as rules. They sit in
conditionals, doc comments, decision records and people's heads, and those sources
disagree more often than anyone expects. This skill finds the rules worth an oath, asks
the user what each one is meant to be, and writes the first oaths from the answers.

The interview is the point. **Never derive intent from the code or the documents.** The
code says what the system does today, and a decision record says what someone meant on
the day it was written. Either may have drifted from what the user wants now, and only
the user can say. Expect about one rule in three to come back different from what you
read.

The same holds for a **prototype**. Code built to explore an idea, by a person or an
agent, made dozens of decisions nobody was asked about. Before it is merged and kept,
run this skill over what it added: the survey is the diff, the interview is short, and
the oaths that come out are what the team agrees to keep. Skip step 7 when the project
already has its Varar section.

Work in this order. Do not write an oath before the interview for its area is done.

## 1. Survey, silently

Read before you ask anything, so that every question you ask is about a fact.

- **The rules.** Look where the system decides something about people, ownership, money
  or a promise: access checks, sign-up and membership, who owns a piece of work, what a
  setting changes, what is deleted and when, what is billed, who is told what.
- **The stated intent.** Decision records, design documents, doc comments that say
  "deliberately" or "never", the names of existing tests. Note where two of them
  disagree, or where one disagrees with the code.
- **The testing that exists.** Unit tests, snapshot or approval tests, end-to-end tests.
  What they already cover well is not a candidate.

## 2. Propose what oaths should cover, and what they should not

Give the user a short list of areas, ordered by value, with two or three surprising
rules in each as evidence that you read the code. Then a list of what you would leave
out. Let them correct both before the interview starts.

An area deserves oaths when:

- its rules are about **who may do what, whose something is, or what was promised**;
- the **intent is subtle**: a reader of the code could not tell why it is this way, or
  that it is on purpose;
- getting it wrong is **quiet**: nothing crashes, someone just sees what they should
  not, or loses track of their work.

Leave out, and say that you are leaving out:

- **Screens.** No clicking, no layout, no wording of buttons. An oath is about a rule,
  and its steps call the code beneath the user interface.
- **What is already tested well another way**: pipelines with approval tests, parsers
  with unit tests, algorithms with tables of cases.
- **Internal invariants**: concurrency, recovery, storage layout. A reader of the
  product does not predict the system from those.
- **Exhaustive cases.** An oath carries the one or two examples that make a rule clear.
  The other forty stay in unit tests.
- **Rules still moving.** A design not yet settled gets its oath when it is built.

## 3. Interview, one area at a time

Ask in rounds of three or four questions, each round on one area. Use the agent's
question tool when it has one, so that each question stands alone on the user's screen.

**Every question states what happens today, in plain words, then asks whether that is
the intent.** The user should never need to open a file to answer.

> Today a colleague at the same publisher cannot open a run they did not start. Only
> the person who started it and our own staff can. Is that the rule you intend?

Write the options as rules, not as yes and no:

- the rule as it is today;
- one or two plausible different rules, each with its consequence;
- where you are unsure of today's behaviour, "not sure what holds today", which sends
  you back to read rather than making the user guess.

While interviewing:

- **Ask about the edges, not the middle.** Who owns it when nobody signed in started it?
  What if the last administrator leaves? What does a visitor who is not signed in see?
  The middle of a rule is rarely where intent and code part.
- **Ask why, when the answer does not say.** The why goes into the oath, and it is the
  part no code holds.
- **Follow an answer where it leads.** An answer often creates a new question: "every
  run has an owner" raises what happens to a mail from someone with no account. Ask it
  in the next round.
- **Read free-text answers twice.** A user who writes their own answer is usually
  correcting your model of the system, not picking a fourth option. If the answer was to
  a different question than the one you asked, say so and ask yours again.
- **Do not argue for the code.** If the user's rule differs from today's behaviour, that
  is a finding, not a misunderstanding.
- **Ask whose rule it is.** The person in front of you may not be the one who decides:
  a pricing rule belongs to whoever owns pricing, a privacy rule to whoever answers for
  it. Offer "not mine to decide" as an option. Record that rule as an open question
  with the name of the person who can answer it, and do not answer it yourself. An
  agent that settles such a question has replaced a conversation between two people.
- **Ask what else.** End the areas with a multiple-choice question listing the ones you
  did not interview, and let the user choose. Their not choosing an area is an answer.

Keep a running record of each answer as one sentence, with a mark where it differs from
the code or from a document:

> Only staff create organisations. *(Today: the first person from an unclaimed domain
> founds one.)*

## 4. Settle the style

A few questions about how the oaths read, asked once:

- **Who the oaths speak about.** Named, invented people beat "the user", because most
  of these rules are about who someone is. Offer names that carry the role.
- **The language** the oaths are written in.
- **The shape of an oath.** The default, unless the user wants another, is rule first,
  examples under it (below).

## 5. Report before writing

Show the user the whole record, grouped by area: each decided rule in one line, each
drift marked, each open question with the person it is waiting for, each area left out.
Open questions get no oath yet. Then settle two things.

**Where the decisions are recorded.** They must outlive the conversation: an issue, a
decision record, or the oaths themselves. Ask which.

**What happens to the drifted rules.** Recommend this:

- The first oaths cover only the rules the user confirmed **and** the code already
  follows. They pass on the day they are written.
- Each drifted rule becomes an item in the project's backlog. Whoever fixes it writes
  its oath first, watches it fail, and then changes the code.

An oath written now for a rule the code breaks leaves the build red until someone gets
round to it, and a red build that everyone expects stops meaning anything.

## 6. Write the first oaths

Set Varar up first if the project has no `varar.config.json` (the `varar-setup` skill),
and follow the `varar` skill for the mechanics. Then, per area:

**One oath per area, a rule per section.** Each section opens with the rule in a short
paragraph of readable prose: what holds, and above all **why**. Then the examples that
illustrate it. The rule is what a reader remembers; the examples are what make it
unmistakable and what the test runner checks.

```markdown
## A job is private to its owner

A manuscript is often under embargo, and an editor's choices in it are their own until
they deliver. So a job is open to the editor who owns it and to our support staff, and
to nobody else, not even a colleague at the same publisher.

Randi Redaktør starts a job on "Fjorden.docx". Randi Redaktør can open the job.

---

Randi Redaktør starts a job on "Fjorden.docx". Her colleague Roar Redaktør is told the
job does not exist.

---

Randi Redaktør starts a job on "Fjorden.docx". Siv Support can open the job.
```

Keep in mind while writing:

- **The rule paragraph must match no step**, or it becomes an example. Reword it until
  it is prose.
- **Few examples.** One that shows the rule, one for each edge the interview turned up.
  If a third example teaches nothing the first two did not, leave it in a unit test.
- **The user's words.** Use the terms from the interview, and the reason they gave.
  Do not improve the why into something they did not say.
- **Steps call the domain code**, at the highest level that is not a screen: a service
  function, a use case, an HTTP API through an in-process client. No browser.
- **Reuse steps across areas.** The same people and the same few verbs carry every
  area. Check which steps exist before adding one.

When an oath is kept, see it broken once by changing an example, then look for unit tests
with the same inputs and outcome and remove them.

## 7. Write the project's Varar section

Add a `## Varar` section to the project's `AGENTS.md` or `CLAUDE.md`, short, holding:

- **What oaths cover here**: the areas, in a line each.
- **What they do not cover**, and what tests those things instead. This is the half
  that keeps the oaths from growing into a second test suite, so write it as plainly
  as the first half.
- **`## Varar style`**: the people and their names, the language, rule first with its
  why and examples under it, steps beneath the user interface, and the command that
  runs the oaths.

## 8. Wrap up

Tell the user what was written, file by file, which rules got an oath, which are
waiting in the backlog for a fix, which are waiting for an answer and from whom, and
which areas were left out on purpose.

The oaths now hold rules that until today lived in one conversation. Suggest that a
colleague who was not part of it reads them before they are merged: an oath is short
enough to read in full, and a rule only one person has seen is not yet the team's.
