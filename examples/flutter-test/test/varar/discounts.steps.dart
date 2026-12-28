import 'package:varar_example_flutter_test/store.dart';
import 'package:varar/varar.dart';

typedef Ctx = ({Store store, String code, String outcome});

final discounts =
    steps<Ctx>(() => (store: Store(), code: '', outcome: ''))
      ..stimulus(
        'orders with {word}',
        (Ctx state, String code) => (
          store: state.store,
          code: code,
          outcome: state.store.order(code),
        ),
      )
      ..stimulus('cancels the order', (Ctx state) {
        state.store.cancel(state.code);
        return state;
      })
      ..sensor('the code is {word}.', (Ctx state) => state.outcome);
