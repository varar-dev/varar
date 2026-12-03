import 'package:varar_example_flutter_test/roman_numerals.dart';
import 'package:varar/varar.dart';

final romanNumerals =
    steps()..sensor(
      'a decimal and a roman number',
      (Object? state, Map<String, String> row) => {
        'decimal': row['decimal'],
        'roman': toRoman(int.parse(row['decimal']!)),
      },
    );
