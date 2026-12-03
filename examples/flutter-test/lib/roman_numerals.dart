const _numerals = [
  ('M', 1000),
  ('CM', 900),
  ('D', 500),
  ('CD', 400),
  ('C', 100),
  ('XC', 90),
  ('L', 50),
  ('XL', 40),
  ('X', 10),
  ('IX', 9),
  ('V', 5),
  ('IV', 4),
  ('I', 1),
];

String toRoman(int number) {
  final result = StringBuffer();
  var rest = number;
  for (final (letter, value) in _numerals) {
    while (rest >= value) {
      rest -= value;
      result.write(letter);
    }
  }
  return result.toString();
}
