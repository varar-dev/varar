// Dart sibling of garden.steps.ts (bundle 30-state-release).
import 'package:varar/varar.dart';

// A second step file, created after the house in its example, so released
// before it. Its gate jams, and the order of the example's release failures
// shows which was released first.
final class Gate {
  var jammed = false;

  void release() {
    if (jammed) throw Exception('the gate jammed');
  }
}

typedef Garden = ({Gate gate});

final fixture =
    steps<Garden>(
      (RunContext run) => (gate: run.use(Gate(), (g) => g.release())),
    )..stimulus('I plant a garden with a jammed gate', (Garden garden) {
      garden.gate.jammed = true;
    });
