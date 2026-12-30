import 'package:varar_example_flutter_test/pharmacy.dart';
import 'package:varar/varar.dart';

typedef Ctx = ({Pharmacy pharmacy, String item, Order order});

final returns =
    steps<Ctx>(
        () => (pharmacy: Pharmacy(), item: '', order: (item: '', quantity: 0)),
      )
      ..stimulus('pharmacy has {int} boxes of {word} in stock', (
        Ctx state,
        int count,
        String item,
      ) {
        state.pharmacy.addStock(item, count);
        return (pharmacy: state.pharmacy, item: item, order: state.order);
      })
      ..stimulus(
        'orders {int} box',
        (Ctx state, int quantity) => (
          pharmacy: state.pharmacy,
          item: state.item,
          order: state.pharmacy.placeOrder(state.item, quantity),
        ),
      )
      ..stimulus('returns it unopened', (Ctx state) {
        state.pharmacy.returnOrder(state.order);
        return state;
      })
      ..sensor('gets her money back', (Ctx state) {
        if (!state.pharmacy.isRefunded(state.order)) {
          throw StateError('expected a refund');
        }
      })
      ..sensor(
        'pharmacy has {int} boxes left',
        (Ctx state) => state.pharmacy.stockOf(state.item),
      );
