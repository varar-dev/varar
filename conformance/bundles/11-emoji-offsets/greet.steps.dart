// Dart sibling of greet.steps.ts (bundle 11-emoji-offsets).
import 'package:varar/varar.dart';

final fixture = steps()
  // Two slots: the {string} capture and the trailing (non-header-bound) table.
  // Both are echoed back so the core actually compares them — the table's data
  // rows only, since the header row is labels and is never compared.
  ..sensor(
    'I greet {string}',
    (Object? state, String name, List<List<String>> table) => [
      name,
      table.sublist(1),
    ],
  );
