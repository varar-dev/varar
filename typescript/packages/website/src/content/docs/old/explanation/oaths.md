---
pagefind: false
banner:
  content: This page is from the old docs. It is being replaced.
title: Oaths
description: An oath is a promise about your software, written as a Markdown document and kept by its examples.
---

An *oath* is a promise about your software, written as a Markdown document.

The document says what the software does, in prose, and backs each claim with
one or more [examples](/old/reference/examples/): concrete cases that run against
the code through [stimuli](/old/reference/stimuli) and [sensors](/old/reference/sensors).

An oath is **kept** when every example in it passes, and **broken** when one
fails. Examples pass or fail; oaths are kept or broken.

## Why a word of its own

It's tedious to talk about "executable markdown", "executable specifications",
"executable documentation" or "markdown tests". *Oath* is one word for a
document that makes promises and can be held to them, as distinct from a
Markdown document that only describes.

The word is about what the document does, not where it is stored. An oath
lives in one Markdown file, and a file is an oath when the
[`docs` globs](/old/reference/configuration/#docs) of `varar.config.json` match it.

## An oath is not an example

The two words are not interchangeable. An oath is the whole promise: its
headings, its explanation, its rules. An example is one piece of evidence for
it. A short oath may hold a single example and a long one dozens, alongside
paragraphs that only explain.

See the [glossary](/old/reference/glossary/) for the exact meaning of each word
Varar uses.
