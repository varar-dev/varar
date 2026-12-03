// runVarar's `declare:` hook — what Flutter's `testWidgets` plugs into — and
// the fixture it hands each example. A stand-in declarer plays testWidgets'
// part, so this runs without Flutter.
import 'dart:io';

import 'package:test/test.dart';
import 'package:varar/varar.dart';
import 'package:varar_test/varar_test.dart';

void main() {
  // runVarar discovers oaths while main() declares tests, so the project must
  // exist before then — not in a setUp.
  final root = Directory.systemTemp.createTempSync('varar-declare');
  File(
    '${root.path}/varar.config.json',
  ).writeAsStringSync('{"docs": {"include": ["varar/**/*.md"], "exclude": []}}');
  File('${root.path}/varar/f.md')
    ..createSync(recursive: true)
    ..writeAsStringSync('The fixture is "tester-1".\n\n---\n\nThe fixture is "tester-2".\n');

  final declared = <String>[];
  var next = 0;
  final fixtureSteps = steps<String>(() => fixture<String>())
    ..sensor('The fixture is {string}', (String state) => state);

  group('declared through the declarer', () {
    runVarar<String>(
      [fixtureSteps],
      root: root.path,
      declare: (description, body) {
        declared.add(description);
        // Like testWidgets: a fresh fixture per example, handed to its body.
        test(description, () => body('tester-${++next}'));
      },
    );
  });

  test('every example went through the declarer', () {
    expect(declared, ['The fixture is "tester-1"', 'The fixture is "tester-2"']);
  });

  test('fixture() outside such an example says how to get one', () {
    expect(
      () => fixture<String>(),
      throwsA(
        isA<StateError>().having((e) => e.message, 'message', contains('declare: testWidgets')),
      ),
    );
  });

  tearDownAll(() => root.deleteSync(recursive: true));
}
