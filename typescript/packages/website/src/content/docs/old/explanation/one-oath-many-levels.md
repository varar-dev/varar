---
pagefind: false
banner:
  content: This page is from the old docs. It is being replaced.
title: Why the same oath is kept at every level
description: A driver is the inverse of the adaptor it talks to. That is what lets one oath run against the domain, an API or a browser, and what a failure at only one level tells you.
---

One oath can run directly against your domain, through an HTTP API, and through
a browser, with the same steps each time.
[Run the same oaths at several levels](/old/how-to/run-oaths-at-several-levels/)
shows how to set that up. This page explains why it works, and what follows
from it.

The idea is Nat Pryce's, from his talk
[Having Our Cake and Eating It](https://speakerdeck.com/npryce/having-our-cake-and-eating-it-at-cukeup-2017)
(CukeUp 2017).

## An adaptor is a function

In a ports-and-adaptors architecture, the HTTP layer of your system has one job.
It takes something technical, a request, and turns it into something the
application understands, a call:

```
POST /loans {"title": "Emma", "due": "2026-06-01"}   →   library.lend("Emma", June 1)
```

Call this function `f`. It maps from the technical domain to the application
domain. In a well-built system it does no business logic: it does not decide
whether the loan is allowed, it only translates.

## A driver is its inverse

A test wants to say `lend("Emma", June 1)`. To reach the system through HTTP,
something must turn that call into the request above. That is the driver, and it
is `f` run backwards: `f⁻¹`.

```
test  →  driver (f⁻¹)  →  HTTP  →  adaptor (f)  →  application
```

Run a call through `f⁻¹` and then through `f`, and you get the call you started
with. The two cancel out. From the test's point of view, the HTTP level behaves
exactly like calling the application directly.

Results travel the other way through a second pair. The adaptor turns the
application's result into a response, and the driver turns the response back
into the result.

## Layers compose

Put a web page in front of the API and there is a second function, `g`, from
clicks and form fields to requests. A browser driver must undo both, so it is
the inverse of the two combined. The same holds for every layer you add: a
load balancer, a CDN, a queue.

At the direct level there is nothing to translate. `f` is the identity, and so
is its inverse. That is why the direct driver in the how-to guide is almost
empty.

## What follows from this

**The same oath must be kept at every level.** If each driver really is the
inverse of its adaptor, every level is the same application seen through a pair
of functions that cancel out. An oath is a statement about the application, so
its verdict cannot depend on the level.

**A failure at only one level points at that level's pair.** When an example
passes directly and fails through HTTP, the business rule is fine. The driver
and the adaptor are not inverses of each other somewhere: a route that maps to
the wrong call, a date that comes back as a string, a field that got dropped.
The search is confined to the translation.

**Neither side of the pair may hold logic.** A driver that computes a fee, or
an adaptor that decides whether a loan is allowed, is no longer just a
translation. The levels can then disagree for reasons that are not in the
application, and the guarantee above is gone.

**The slow levels test the translations, not the rules.** The direct level has
already checked every rule. Running an oath again through HTTP checks `f` and
its inverse for the calls that oath makes. This is why a slow level can run far
fewer oaths than the fast one without losing much.

**A pair can be tested on its own.** Since the claim is "these two functions
cancel out", you can check it without any oath: turn a call into a request and
back, and compare.

## Only one direction has to hold

The driver must produce a request that the adaptor turns back into the same
call. The reverse is not required. Many different requests may map to the same
call: fields in another order, a form submitted by keyboard instead of mouse, a
page reached by another route. The driver picks one of them. Which one it picks
is a choice, and a system with several ways in may deserve a driver for each.

## Varar has such a pair of its own

A [custom parameter type](/old/reference/custom-parameters/) pairs `parse` with
`format`. `parse` turns the text `£2.50` into a money value, and `format` turns
a money value back into `£2.50`, so a mismatch is shown in the document's own
notation.

That is the same relationship one level up: the Markdown is a technical domain
too, and the parameter type is the adaptor between it and your domain. An oath
reaches your system through two translations, one that Varar provides and one
that your driver does.
