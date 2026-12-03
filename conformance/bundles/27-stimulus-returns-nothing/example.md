# Stimulus returns nothing

A stimulus whose effect lives entirely in the system under test returns
nothing, and the state carries on unchanged. Nothing is not an empty state: it
does not wipe what earlier stimuli built.

## Returning nothing from a stimulus leaves the state unchanged

I set a to 1. I change nothing. Then a is 1.
