// Dart sibling of flights.steps.ts (bundle 29-shared-parameter-type).
import 'package:varar/varar.dart';

typedef Ctx = ({String? dest});

// Uses {airport}, which places.steps.dart declares. Parameter types live in
// one registry for the whole project, so the name resolves here — and this
// file loads FIRST (bundles load their step files in name order), so the
// bundle also pins that a type may be declared after the steps that use it.
final fixture = steps<Ctx>(() => (dest: null))
  ..stimulus('I fly to {airport}', (Ctx state, String dest) => (dest: dest))
  // The trailing "." is matched literally, so {word} captures just the code.
  ..sensor('The destination code is {word}.', (Ctx state) => state.dest);
