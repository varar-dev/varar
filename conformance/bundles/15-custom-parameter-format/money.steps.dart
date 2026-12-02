// Dart sibling of money.steps.ts (bundle 15-custom-parameter-format).
import 'package:varar/varar.dart';

// Custom {money} parameter type with a `format` — the inverse of `parse`,
// rendering a value back in the document's notation. The sensor returns the
// WRONG Money on purpose: the golden pins the formatted actual ("£2.60"),
// proving every port renders parameter mismatches through `format`
// identically.
typedef Money = ({String currency, double value});

final fixture = steps()
  ..param(
    'money',
    RegExp(r'£\d+\.\d{2}'),
    (String raw) => (currency: 'GBP', value: double.parse(raw.substring(1))),
    (Money m) => '£${m.value.toStringAsFixed(2)}',
  )
  ..sensor('The late fee is {money}', () => (currency: 'GBP', value: 2.6));
