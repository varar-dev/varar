import 'package:flutter_test/flutter_test.dart';
import 'package:varar_test/varar_test.dart';

import 'varar/deep_thought.steps.dart';
import 'varar/checkout.steps.dart';

void main() => runVarar([deepThought, checkout], declare: testWidgets);
