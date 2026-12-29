<!-- @library -->
# Tag comments

An HTML comment is not prose and not a delimiter (ADR 0020). A comment whose
whole content is `@name` tokens tags what comes next: the whole oath when it sits
above the first heading, a section when a heading follows it, and an example
when a paragraph does. Tags are not part of an example's name or key.

I add 1. The total is 1.

<!-- @slow @browser -->
## A tagged section

I add 2. The total is 2.

### A subsection inherits its section's tags

I add 3. The total is 3.

---

<!-- @smoke -->
I add 4. The total is 4.

## A section with no tags of its own

I add 5. The total is 5.

---

<!-- an ordinary comment, ignored -->
I add 6. The total is 6.

---

<!-- @smoke @smoke -->
I add 7. The total is 7.

## A comment is not a delimiter

- I add 8.

<!-- @late -->
- The total is 8.

## A comment inside a line stays text

I add 9. The total is 9. A note <!-- nine --> in the text stays in the key.

## Every row of a header-bound table carries its paragraph's tags

<!-- @rows -->
I add amount and expect total:

| amount | total |
| ------ | ----- |
| 10     | 10    |
| 11     | 11    |

## A referenced section lends its steps, not its tags

<!-- @here -->
[Shared](./shared.md#shared-setup)

The total is 12.

## An example in a subsection is enough for its tagged section

<!-- @parent -->
### The tagged section holds only prose of its own

Nothing here matches a step.

#### Its subsection holds the example

I add 13. The total is 13.

## A tagged section that is referenced still counts

<!-- @lent -->
### Lent setup

I add 14.

### The example that borrows it

[Lent setup](#lent-setup)

The total is 14.

<!-- @declared -->
## A tagged section with no example tags nothing

This section is all prose: no paragraph in it matches a step.

### Its subsection has no example either

Still prose.

## Tags that tag nothing

<!-- @before-a-table -->
| a |
| - |
| 1 |

<!-- @before-a-break -->
---

<!-- @before-prose -->
This paragraph is prose: it matches no step.

<!-- @at-the-end -->
