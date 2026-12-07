from varar import steps

# Declares {airport} once, for every step file: IATA code, lowercased by the
# parse function. flights.steps.py asserts the lowercasing (the .md says
# "osl"), so the parse function declared HERE must run for a step THERE.
param, stimulus, _sensor = steps(lambda: {})
param("airport", "[A-Z]{3}", parse=lambda code: code.lower())


@stimulus("I check in at {airport}")
def _(state, checked_in_at):
    return {"checked_in_at": checked_in_at}
