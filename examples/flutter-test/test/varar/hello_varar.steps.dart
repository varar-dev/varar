import 'package:varar/varar.dart';

typedef Ctx = ({String greeting, int result});

final helloVarar =
    steps<Ctx>(() => (greeting: '', result: 0))
      ..stimulus(
        'I greet {string}',
        (Ctx state, String name) => (
          greeting: 'Hello, $name!',
          result: state.result,
        ),
      )
      ..sensor('the greeting should be {string}', (Ctx state) => state.greeting)
      ..stimulus(
        'expression `{int}+{int}`',
        (Ctx state, int a, int b) => (greeting: state.greeting, result: a + b),
      )
      ..sensor('evaluate to `{int}`', (Ctx state) => state.result);
