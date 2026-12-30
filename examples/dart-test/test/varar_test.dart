import 'package:varar_test/varar_test.dart';

import 'varar/bar_chart.steps.dart';
import 'varar/deep_thought.steps.dart';
import 'varar/hello_varar.steps.dart';
import 'varar/library.steps.dart';
import 'varar/returns.steps.dart';
import 'varar/roman_numerals.steps.dart';
import 'varar/svg_comparator.steps.dart';
import 'varar/tables_and_docstrings.steps.dart';
import 'varar/yahtzee.steps.dart';

// Runs every Markdown oath matched by varar.config.json — one test per
// example — through the package:test adapter.
//
//   dart test                        # one test per example, all green
//   dart test --reporter expanded    # lists every example
//   dart test --name yahtzee         # run a single oath
//   VARAR_UPDATE=1 dart test         # accept drift
void main() => runVarar([
  barChartSteps,
  deepThought,
  helloVarar,
  library,
  returns,
  romanNumerals,
  svgComparator,
  tablesAndDocstrings,
  yahtzee,
]);
