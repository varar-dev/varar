import 'package:varar_example_flutter_test/yahtzee.dart';
import 'package:varar/varar.dart';

final yahtzee =
    steps()..sensor('Examples of dice, category and score', (
      Object? state,
      Map<String, String> row,
    ) {
      final dice = [
        for (final d in row['dice']!.split(',')) int.parse(d.trim()),
      ];
      return {'score': score(dice, row['category']!)};
    });
