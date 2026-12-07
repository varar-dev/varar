from varar import steps

# Declares {airport} once, for every step file: IATA code, lowercased by the
# parse function. flights.steps.py asserts the lowercasing (the .md says
# "osl"), so the parse function declared HERE must run for a step THERE.
param, stimulus, sensor = steps(lambda: {})
param("airport", "[A-Z]{3}", parse=lambda code: code.lower())


@stimulus("I check in at {airport}")
def _(state, checked_in_at):
    return {"checked_in_at": checked_in_at}


# Runs after flights.steps.py has written its own state. Each step file has its
# own state, so this one still holds the check-in; a harness that shared one
# state between step files would have lost it, and this sensor fails.
@sensor("I checked in at {airport}")
def _(state, _expected):
    return state.get("checked_in_at")
