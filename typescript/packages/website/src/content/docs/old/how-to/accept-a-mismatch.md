---
pagefind: false
banner:
  content: This page is from the old docs. It is being replaced.
title: Accept a mismatch
description: When the software is right and the oath is out of date, make the oath say what the software did, from the last test run.
draft: true
---

This guide shows you how to update an oath after a test run found it out of
date: a table cell, a number in a sentence, a doc string or an image that no
longer says what the software does.

Accept a mismatch only when the software is right. When the software is
wrong, fix the software.

## Run the tests

Accepting works from the result of the last run, so run your tests first. The
example that fails names the cell:

```
note: expected a novel but was a classic
```

## Accept in the editor

1. Open the oath. The mismatched cell is underlined.
2. Put the cursor on it and open the quick-fix menu.
3. Choose **Replace with actual**. For an image, choose **Accept the image the
   run produced**.

The editor replaces the text of that one cell, or copies the image the run
wrote over the one the oath points at.

## Accept with a coding agent

Ask the agent to accept the mismatches of the oath. It calls the
[`accept_mismatch`](/old/reference/mcp/#tools) tool, which accepts every mismatch
of the oath, or of one example when given a line. The tool answers with each
replacement and copy it made, and each cell it skipped.

## Run the tests again

An example stops at its first failing step, so a run reports one mismatch per
example. Run the tests again, and accept again if a later step also differs.

Review the change as you would any other, and commit it.

## When nothing is offered

- **The oath changed since the run.** The result no longer fits the text. Run
  the tests again.
- **The value has no notation.** A parameter whose type has no
  [`format`](/old/reference/custom-parameters/#format) cannot be written back.
  Give the type a `format`, or edit the oath by hand.
- **The text does not fit.** A table cell cannot hold a line break or a bare
  `|`, and a doc string must end its last line. Edit the oath by hand.
