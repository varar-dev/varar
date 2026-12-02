// Dart sibling of numerals.steps.ts (bundle 01-roman-numerals).
import 'package:varar/varar.dart';

typedef Ctx = ({String? result});

const roman = {1: 'I', 4: 'IV', 9: 'IX', 40: 'XL'};

final fixture = steps<Ctx>(() => (result: null))
  ..stimulus(
    'I convert {int} to roman numerals',
    (Ctx state, int n) => (result: roman[n]),
  )
  // The trailing "." is matched literally, so {word} captures just the numeral
  // and the sensor can return the observed value for the core to compare.
  ..sensor('The result is {word}.', (Ctx state) => state.result);
