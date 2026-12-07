import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:varar/varar.dart';
import 'package:varar_example_flutter_test/counter_app.dart';
import 'package:varar_test/varar_test.dart';

// The state holds the WidgetTester of the example that is running: runVarar is
// called with `declare: testWidgets`, so fixture<WidgetTester>() is that
// example's tester.
typedef Ctx = ({WidgetTester tester});

int _shown(WidgetTester tester) =>
    int.parse(tester.widget<Text>(find.byKey(const Key('count'))).data!);

final counter =
    steps<Ctx>(() => (tester: fixture<WidgetTester>()))
      ..stimulus('The app starts', (Ctx state) async {
        await state.tester.pumpWidget(const CounterApp());
      })
      ..stimulus('I tap the plus button twice', (Ctx state) async {
        for (var i = 0; i < 2; i++) {
          await state.tester.tap(find.byTooltip('Increment'));
          await state.tester.pump();
        }
      })
      ..sensor('the counter shows {int}', (Ctx state) => _shown(state.tester));
