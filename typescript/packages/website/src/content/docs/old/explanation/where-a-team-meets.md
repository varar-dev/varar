---
pagefind: false
banner:
  content: This page is from the old docs. It is being replaced.
title: Oaths are where a team meets
description: Coding agents made code fast and conversation optional. Why the oath is the artefact a team can still afford to discuss, and what it cannot stand in for.
---

Software teams balance speed against quality with a set of practices that are
all, underneath, people talking to each other: agreeing what to build, working
out a design, reading each other's code. Coding agents put every one of them
under strain. Chris Loy describes three shifts in
[Coding too fast to collaborate](https://chrisloy.dev/post/2026/07/19/coding-too-fast-to-collaborate):
engineers work out designs with their agent instead of a colleague; the backlog
drains faster than product people can fill it, so implementation runs ahead of
specification; and review becomes the bottleneck, tempting teams to hand that
to an agent as well.

Each shift is locally sensible. Together they produce a team whose members no
longer talk, and whose knowledge of its own system lives in separate
conversations between one person and one agent.

Varar does not fix this. It does change the cost of the conversations that
matter most, and this page is about where that helps and where it does not.

## Code got cheap; agreement did not

An agent can produce in an hour more code than a colleague can carefully read
in a day. Nothing comparable happened to deciding what the software should do.
A rule about who may see a manuscript, or what a refund includes, takes as long
to settle as it ever did, and it is still settled by people.

An oath holds only that slow part: the rules, each with a reason and a few
examples, in the team's own words. A feature that is two thousand lines of code
is often twenty lines of oath. That is a size people can still read in full,
argue about, and remember.

[Oaths that can't be theatre](/old/explanation/no-theatre/) draws a line: the tooling
guards the link between the document and the code, and cannot guard what the
document means. Meaning is exactly the part that needs a second person. An
agent that writes both the oath and the code brings the same blind spots to
both, and a rule that only its author has read is not yet something the team
knows.

## Review, when there is too much to review

Peer review does two jobs. It is a quality gate, and it spreads knowledge, so
that more than one person understands each part of the system. Automating
review away loses the second job entirely.

Reading the oath diff first keeps both within reach. It says what the change
promises, in a form a reviewer can finish, and it tells them how to spend the
attention they have left:

- **The oaths did not change, and the code did.** Behaviour is held in place;
  read the code for structure.
- **An example was added or a value changed.** A rule moved. Ask whether it is
  the right rule before asking whether the code is good.
- **An example disappeared, or `varar.lock` changed.** A promise was withdrawn.
  That deserves a reason from a person.

This is triage, not a substitute. An oath says what the system does and nothing
about how it is built. A team that reads only oaths will share its
understanding of the product and lose its understanding of the code.

## When product can't keep up

Where engineering capacity is no longer the constraint, requirements run out,
and teams start building before anyone has specified much. Prototyping is a
reasonable response. What it leaves behind is code that embodies dozens of
decisions nobody made deliberately.

The oath is a cheap thing to say yes or no to. Someone who has no time to write
a specification can still read one page that states, rule by rule, what the
prototype does, and mark the rules that are wrong. So the order can be
reversed: build to explore, then extract the rules and have them confirmed
before the code is kept. Expect a fair share of them to come back different.

What matters is that the question reaches the person who owns the answer. An
agent asked "what should happen when the last administrator leaves?" will
answer, plausibly and at once. That is the moment a conversation between two
colleagues is replaced by one between a person and a tool.

## What an oath is not

Technical design happens somewhere else. How the system is partitioned, what it
depends on, what it trades away — these are argued at whiteboards and recorded
in decision records, and no oath captures them. The closest an oath comes is
its vocabulary: the handful of steps a team writes its examples from is a small
model of the domain, and two people phrasing the same step differently is often
the first sign that they haven't talked.

Nor does an oath make anyone talk. It makes the cheapest place to talk easy to
find, and it makes skipping the conversation visible in a diff.

## Knowledge the team holds together

Collaboration practices exist to build expertise that is wider than one
person's and specific to one business. When each engineer works alone with an
agent, that expertise stops accumulating anywhere shared.

A set of oaths is that knowledge in a form that is written down, readable by
everyone including the people who do not program, and checked against the code
on every run. It is not all of what a team knows. It is the part that says
what the system has promised, and it is small enough to keep reading together.
