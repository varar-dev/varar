# Stimulus returns something that is not a state

A stimulus returns the complete next state, or nothing. Anything else — a
number, say — is a mistake, and the step fails where it was made rather than
handing the next step a state it cannot read.

## A stimulus that returns a number fails

I return the number 42 as the state.

```error
a stimulus must return the complete next state, or nothing to leave it unchanged
```
