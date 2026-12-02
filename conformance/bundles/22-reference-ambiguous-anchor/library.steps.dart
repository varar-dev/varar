// Dart sibling of library.steps.ts (bundle 22-reference-ambiguous-anchor).
import 'package:varar/varar.dart';

typedef Ctx = ({int shelf});

final fixture = steps<Ctx>(() => (shelf: 0))
  ..stimulus(
    'I shelve {int} books',
    (Ctx state, int n) => (shelf: state.shelf + n),
  )
  ..stimulus('I borrow a book', (Ctx state) => (shelf: state.shelf - 1))
  ..sensor('The shelf holds {int} books', (Ctx state) => state.shelf);
