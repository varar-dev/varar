import 'package:varar/varar.dart';

final tablesAndDocstrings =
    steps()
      ..sensor(
        'Uppercase each one:',
        (Object? state, List<List<String>> rows) => [
          for (final [before, ...] in rows.skip(1))
            {'before': before, 'after': before.toUpperCase()},
        ],
      )
      ..sensor(
        'Greet {word}:',
        (Object? state, String name) => [name, 'Hello, $name!\n'],
      );
