// Dart sibling of replacement.steps.ts (bundle 39-replacement).
import 'package:varar/varar.dart';

// Every sensor returns the WRONG value on purpose. The golden pins each
// mismatched cell's `replacement` (ADR 0024): the exact text that would make
// the cell pass, or its absence when the core cannot write one.
final fixture = steps()
  ..param('mark', RegExp(r'[A-Z]\d'))
  ..sensor('The shelf holds {int} books', () => 6)
  ..sensor('The title is {string}', () => "Dune's end")
  ..sensor('The author is {string}', () => 'the "other" Herbert')
  ..sensor('The motto is {string}', () => '"Fear" isn\'t it')
  ..sensor('Books of the genre {word} are here', () => 'science')
  // {mark} has no format, so its text is only a rendering.
  ..sensor('The shelf mark is {mark}', () => 'B2')
  ..sensor(
    'The blurb reads:',
    (Object? state, String blurb) => 'A girl and a sea.\n',
  )
  ..sensor(
    'The dedication reads:',
    (Object? state, String dedication) => 'For the planners.',
  )
  // The first row's note would end the cell; the second row's is fine.
  ..sensor(
    'The catalogue lists:',
    (Object? state, List<List<String>> rows) => [
      ['Dune', 'first | of six'],
      ['Emma', 'a classic'],
    ],
  );
