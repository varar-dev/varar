// Dart sibling of basket.steps.ts (bundle 18-multi-table-example).
import 'package:varar/varar.dart';

// The two Given/And paragraphs each carry a table and are separated by a blank
// line. They must merge into ONE example that shares state, so the sensor
// reads back 1 user and 1 asset. The second example — separated by the prose
// paragraph — starts from a fresh, empty basket. See ADR 0012.
typedef Basket = ({List<String> users, List<String> assets});

final fixture =
    steps<Basket>(() => (users: const <String>[], assets: const <String>[]))
      ..stimulus(
        'the following users have been imported',
        (Basket state, List<List<String>> rows) => (
          users: [for (final r in rows.skip(1)) r.first],
          assets: state.assets,
        ),
      )
      ..stimulus(
        'the following assets have been imported',
        (Basket state, List<List<String>> rows) => (
          users: state.users,
          assets: [for (final r in rows.skip(1)) r.first],
        ),
      )
      ..sensor(
        'the basket contains {int} user(s) and {int} asset(s)',
        (Basket state) => [state.users.length, state.assets.length],
      );
