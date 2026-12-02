// Dart sibling of airports.steps.ts (bundle 13-custom-parameter-type).
import 'package:varar/varar.dart';

typedef Ctx = ({String? dest});

final fixture = steps<Ctx>(() => (dest: null))
  // Custom {airport} parameter type: IATA code, lowercased by the parse
  // function. The lowercasing is asserted by the sensor (the .md says "lhr"),
  // so an identity parse fails this bundle — proving parse functions execute.
  ..param('airport', RegExp(r'[A-Z]{3}'), (String code) => code.toLowerCase())
  ..stimulus('I fly to {airport}', (Ctx state, String dest) => (dest: dest))
  // The trailing "." is matched literally, so {word} captures just the code.
  ..sensor('The destination code is {word}.', (Ctx state) => state.dest);
