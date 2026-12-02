# Matching a card payment to the bank

## Only the verdict is checked

Each pair below is judged on its days alone:

| paid | posted | verdict  | why                        |
| ---- | ------ | -------- | -------------------------- |
| 15   | 15     | high     | posted the day it was paid |
| 15   | 16     | medium   | posted a day late          |
| 15   | 18     | low      | three days late, the edge  |
| 15   | 19     | no match | a day past the window      |

## A misspelt column is an error, not a pass

Each pair below is judged with a typo:

| paid | posted | verdict |
| ---- | ------ | ------- |
| 15   | 15     | high    |

```error
unknown column "verdcit"
```
