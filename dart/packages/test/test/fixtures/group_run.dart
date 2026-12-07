// Not a test file on its own (no `_test` suffix): group_run_test.dart runs it
// with `dart test`, against the project VARAR_FIXTURE_ROOT names, so
// runVarar reads VARAR_GROUP from a real environment.
import 'dart:io';

import 'package:varar/varar.dart';
import 'package:varar_test/varar_test.dart';

final withdraw = steps()..stimulus('I withdraw {int}', () {});

void main() => runVarar([withdraw], root: Platform.environment['VARAR_FIXTURE_ROOT']!);
