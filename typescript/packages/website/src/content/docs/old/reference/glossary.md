---
pagefind: false
banner:
  content: This page is from the old docs. It is being replaced.
title: Glossary
description: The exact meaning of each word Varar uses — oath, example, paragraph, step, stimulus, sensor, drift — and which words it avoids.
---

Each word below has one meaning throughout the documentation, the diagnostics
and the tools.

## Words Varar uses

| Word | Meaning |
| --- | --- |
| **oath** | A promise about your software, written as one Markdown document: every file the [`docs` globs](/old/reference/configuration/#docs) match. Never a part of a document. |
| **kept**, **broken** | An oath is kept when every example in it passes, and broken when one fails. |
| **example** | The unit that runs: one or more adjacent matching paragraphs, with the tables, doc strings and images attached to them. It passes or fails. Most people would call this a test. Varar calls it an example, because it is a concrete case that illustrates what the oath promises. See [Examples](/old/reference/examples/). |
| **paragraph** | A block of the Markdown document. A paragraph in which a sentence matches a step belongs to an example. Any other paragraph is prose. |
| **prose** | A paragraph in which no sentence matches a step. It explains, and never runs. |
| **sentence** | The unit that is matched against step expressions. |
| **step** | A sentence that matches a step definition, or the definition itself: an expression and the function it runs. |
| **stimulus** | A step that drives the software: it sets up state or acts on it. See [Stimuli](/old/reference/stimuli/). |
| **sensor** | A step that observes the software and returns what it saw, for comparison with the document. See [Sensors](/old/reference/sensors/). |
| **image block** | A paragraph that holds one image and nothing else. It attaches to the step before it. See [Images](/old/reference/images/). |
| **comparator** | The function a project registers to decide whether two images of one media type are the same. Varar ships none. |
| **state** | What one example's steps share. Each example starts with a fresh one. |
| **drift** | A paragraph that `varar.lock` records as part of an example and that no longer matches any step. See [Drift detection](/old/reference/examples/#drift-detection). |
| **group** | A named selection of examples, declared in `varar.config.json`. See [`groups`](/old/reference/configuration/#groups). |
| **tag** | A name attached to an example or a section by an HTML comment, used to select examples into a group. |
| **reference** | A link-only paragraph that runs another section's steps in its place. See [Reference blocks](/old/reference/examples/#reference-blocks). |
| **diagnostic** | A problem found by reading the oaths and step files, without running anything. See [Diagnostics](/old/reference/diagnostics/). |
| **run result** | The record of one oath's run, written to `.varar/`. See [Run results](/old/reference/run-results/). |

## Words with a narrower meaning than you may expect

| Word | How Varar uses it |
| --- | --- |
| **test** | What your test runner runs and reports. Each example becomes one test in the test runner, named after the example, so its report shows one passing or failing test per example. |
| **scenario** | Cucumber's word for an example. Used only when comparing Varar with Cucumber. |
| **keyword** | `Given`, `When` and `Then` are ordinary words in a sentence. Varar never matches on them. |
