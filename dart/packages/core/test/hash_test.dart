import 'package:test/test.dart';
import 'package:varar_core/varar_core.dart';

void main() {
  test('hashSource is deterministic for the same input', () {
    expect(hashSource('abc'), hashSource('abc'));
  });

  test('hashSource changes for a one-character difference', () {
    expect(hashSource('abc'), isNot(hashSource('abd')));
  });

  test('hashSource is namespaced with the algorithm prefix', () {
    expect(hashSource('abc'), startsWith('fnv1a:'));
  });

  test('hashSource matches a stable known vector (pins the algorithm)', () {
    expect(hashSource('hello'), 'fnv1a:4f9f2cab');
    expect(hashSource('abc'), 'fnv1a:1a47e90b');
    expect(hashSource('# Title\n'), 'fnv1a:4eace75e');
  });

  test('hashSource hashes UTF-16 code units, so an astral character counts twice', () {
    expect(hashSource('😀'), hashSource('😀'));
    expect(hashSource('😀'), isNot(hashSource('\ud83d')));
  });
}
