// Dart sibling of coach.steps.ts (bundle 35-soft-line-breaks).
import 'package:varar/varar.dart';

typedef Ctx = ({String coach});

// A soft line break reads as a space: these steps match across wrapped lines,
// and a {string} that wraps captures its words joined by one space.
final fixture = steps<Ctx>(() => (coach: ''))
  ..stimulus(
    'agent joins with the agent link as {string}',
    (Ctx state, String coach) => (coach: coach),
  )
  ..sensor('the coach is {string}', (Ctx state, String coach) => state.coach);
