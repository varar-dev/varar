import 'package:varar_example_flutter_test/bar_chart.dart';
import 'package:varar/varar.dart';

typedef Ctx = ({List<int> sales});

final barChartSteps =
    steps<Ctx>(() => (sales: const <int>[]))
      ..stimulus(
        'Sales were {int}, {int} and {int}',
        (Ctx state, int a, int b, int c) => (sales: [a, b, c]),
      )
      // The image after the sentence is this sensor's one slot: it returns the
      // chart it drew, and the comparator registered for SVG decides whether
      // it is the one in the oath.
      ..sensor(
        'The chart looks like this:',
        (Ctx state) => barChart(state.sales),
      );
