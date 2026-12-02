from varar import steps

param, stimulus, sensor = steps(lambda: {})


# How far apart the two days are decides the verdict: the same day is high,
# up to two days medium, three days low, and beyond that no match.
def verdict(paid: str, posted: str) -> str:
    days = abs(int(posted) - int(paid))
    if days == 0:
        return "high"
    if days <= 2:
        return "medium"
    if days == 3:
        return "low"
    return "no match"


# A whole-table check that returns records with only the column it computes
# (#114): the inputs and the "why" column are for people, and are not checked.
@sensor("Each pair below is judged on its days alone:")
def _(state, rows):
    return [{"verdict": verdict(row[0], row[1])} for row in rows[1:]]


# A misspelt key names no column, so it is a shape error rather than a row
# that silently checks nothing.
@sensor("Each pair below is judged with a typo:")
def _(state, rows):
    return [{"verdcit": "high"} for _row in rows[1:]]
