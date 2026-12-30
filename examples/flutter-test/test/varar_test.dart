import 'package:flutter_test/flutter_test.dart';
import 'package:varar_test/varar_test.dart';

import 'varar/counter.steps.dart';
import 'varar/bar_chart.steps.dart';
import 'varar/deep_thought.steps.dart';
import 'varar/hello_varar.steps.dart';
import 'varar/library.steps.dart';
import 'varar/returns.steps.dart';
import 'varar/roman_numerals.steps.dart';
import 'varar/svg_comparator.steps.dart';
import 'varar/tables_and_docstrings.steps.dart';
import 'varar/yahtzee.steps.dart';

// Runs every Markdown oath matched by varar.config.json — one widget test per
// example — through the package:test adapter. `declare: testWidgets` is what
// makes each example a widget test, with its WidgetTester available to the
// steps as fixture<WidgetTester>().
//
//   flutter test                     # one test per example, all green
//   flutter test --name counter      # run a single oath
//   VARAR_UPDATE=1 flutter test      # accept drift
void main() => runVarar([
  counter,
  barChartSteps,
  deepThought,
  helloVarar,
  library,
  returns,
  romanNumerals,
  svgComparator,
  tablesAndDocstrings,
  yahtzee,
], declare: testWidgets);
