# An example needs a sensor

An example in which every step is a stimulus checks nothing but that its steps
don't throw. That is `example-without-sensor`. It is a warning unless
`diagnostics` in varar.config.json says otherwise, and this bundle's
`diagnostics.json` makes it an error.

## Every step is a stimulus

I add 2. I add 3.

## One sensor is enough, wherever it sits

I add 2. The total is 2. I add 3.

## An expected failure is its own outcome

I add 1000.

```error
1000 is too much
```

## Each example is judged on its own

I add 1.

---

I add 4. The total is 4.

---

I add 5.

## A table bound by its header runs a sensor per row

I add amount and expect total.

| amount | total |
| ------ | ----- |
| 1      | 1     |
| 2      | 2     |
