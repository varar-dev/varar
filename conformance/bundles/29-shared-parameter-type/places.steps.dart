// Dart sibling of places.steps.ts (bundle 29-shared-parameter-type).
import 'package:varar/varar.dart';

typedef Ctx = ({String? checkedInAt});

final fixture = steps<Ctx>(() => (checkedInAt: null))
  // Declares {airport} once, for every step file: IATA code, lowercased by
  // the parse function. flights.steps.dart asserts the lowercasing (the .md
  // says "osl"), so the parse function declared HERE must run for a step
  // THERE.
  ..param('airport', RegExp(r'[A-Z]{3}'), (String code) => code.toLowerCase())
  ..stimulus(
    'I check in at {airport}',
    (Ctx state, String checkedInAt) => (checkedInAt: checkedInAt),
  )
  // Runs after flights.steps.dart has written its own state. Each step file
  // has its own state, so this one still holds the check-in; a harness that
  // shared one state between step files would have lost it, and this sensor
  // fails.
  ..sensor('I checked in at {airport}', (Ctx state) => state.checkedInAt);
