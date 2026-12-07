// Dart sibling of house.steps.ts (bundle 30-state-release).
import 'package:varar/varar.dart';

// Every acquire and release, in order, for the last example to read. Top-level
// on purpose: it must outlive the examples it records.
final _log = <String>[];
var _houses = 0;
var _collapseNext = false;

// What this file throws: its message, bare, is what the log and the trace show.
final class _Trouble implements Exception {
  _Trouble(this.message);
  final String message;
  @override
  String toString() => message;
}

// A door or a window. It is released through the run context, and its release
// sees what failed the example there. A jammed one is still logged as
// released, then throws.
final class Opening {
  Opening(this.house, this.name, this.run) {
    _log.add('house $house: acquire $name');
  }
  final int house;
  final String name;
  final RunContext run;
  var jammed = false;

  void release() {
    final seen = run.failure;
    _log.add(
      'house $house: release $name${seen == null ? '' : ', seeing: $seen'}',
    );
    if (jammed) throw _Trouble('the $name jammed');
  }
}

typedef House = ({Opening door, Opening window, bool painted});

final fixture =
    steps<House>((RunContext run) {
        final number = ++_houses;
        final door = run.use(Opening(number, 'door', run), (o) => o.release());
        if (_collapseNext) {
          _collapseNext = false;
          throw _Trouble('house $number fell down');
        }
        final window = run.use(
          Opening(number, 'window', run),
          (o) => o.release(),
        );
        return (door: door, window: window, painted: false);
      })
      ..stimulus('I build a house', () {})
      ..stimulus('I build a house with a jammed door', (House house) {
        house.door.jammed = true;
      })
      ..stimulus('I build a house with a jammed door and a jammed window', (
        House house,
      ) {
        house.door.jammed = true;
        house.window.jammed = true;
      })
      // Replaces the state with a new value holding the same openings.
      ..stimulus(
        'I paint the house',
        (House house) =>
            (door: house.door, window: house.window, painted: true),
      )
      ..stimulus('The next house falls down while it is built', () {
        _collapseNext = true;
      })
      ..stimulus('The roof falls in', () {
        throw _Trouble('the roof fell in');
      })
      ..sensor(
        'The house has {int} openings',
        (House house) => [house.door, house.window].length,
      )
      ..sensor('The log reads:', () => '${_log.join('\n')}\n');
