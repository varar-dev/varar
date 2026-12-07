# State release

A step file's factory may acquire things for an example — a server, a page, a
connection — and whatever it acquired is released when the example ends: after
a pass, after a failure, and when the factory itself throws. Resources are
released last acquired first, and step files last created first. A release sees
what failed the example, and an error while releasing is reported beside the
example's own outcome, never instead of it (ADR 0021).

Every house acquires a door and then a window, and numbers itself. Each acquire
and release is written to a log, which the last example reads.

## A passing example releases what its factory acquired

I build a house. The house has 2 openings.

## A failing step does not stop the release, which sees the failure

I build a house. The roof falls in.

## A stimulus that replaces the state does not lose what was acquired

I build a house. I paint the house. The house has 2 openings.

## A factory that throws still releases what it acquired before throwing

The next house falls down while it is built.

---

I build a house.

## Step files are released in reverse order of creation, and every release runs

I build a house with a jammed door and a jammed window.
I plant a garden with a jammed gate.

## A release that throws fails a passing example

I build a house with a jammed door.

## A release that throws is reported beside the example's own failure

I build a house with a jammed door. The roof falls in.

## The log

The log reads:

```text
house 1: acquire door
house 1: acquire window
house 1: release window
house 1: release door
house 2: acquire door
house 2: acquire window
house 2: release window, seeing: the roof fell in
house 2: release door, seeing: the roof fell in
house 3: acquire door
house 3: acquire window
house 3: release window
house 3: release door
house 4: acquire door
house 4: acquire window
house 4: release window
house 4: release door
house 5: acquire door
house 5: release door, seeing: house 5 fell down
house 6: acquire door
house 6: acquire window
house 6: release window
house 6: release door
house 7: acquire door
house 7: acquire window
house 7: release window
house 7: release door
house 8: acquire door
house 8: acquire window
house 8: release window, seeing: the roof fell in
house 8: release door, seeing: the roof fell in
house 9: acquire door
house 9: acquire window
```
