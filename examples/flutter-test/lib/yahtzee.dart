int score(List<int> dice, String category) {
  final counts = <int, int>{};
  for (final d in dice) {
    counts[d] = (counts[d] ?? 0) + 1;
  }
  final sum = dice.fold(0, (a, b) => a + b);
  int sumOf(int face) => (counts[face] ?? 0) * face;
  List<int> facesWith(int n) => [
    for (final MapEntry(key: face, value: count) in counts.entries)
      if (count >= n) face,
  ];
  int ofAKind(int n) {
    final faces = facesWith(n);
    return faces.isEmpty ? 0 : n * faces.reduce((a, b) => a > b ? a : b);
  }

  final sorted = ([...dice]..sort()).join();

  switch (category) {
    case 'ones':
      return sumOf(1);
    case 'twos':
      return sumOf(2);
    case 'threes':
      return sumOf(3);
    case 'fours':
      return sumOf(4);
    case 'fives':
      return sumOf(5);
    case 'sixes':
      return sumOf(6);
    case 'pair':
      return ofAKind(2);
    case 'two pairs':
      final pairs = facesWith(2);
      return pairs.length >= 2 ? pairs.fold(0, (a, face) => a + 2 * face) : 0;
    case 'three of a kind':
      return ofAKind(3);
    case 'four of a kind':
      return ofAKind(4);
    case 'small straight':
      return sorted == '12345' ? 15 : 0;
    case 'large straight':
      return sorted == '23456' ? 20 : 0;
    case 'full house':
      final cs = counts.values.toList()..sort();
      return cs.length == 2 && cs[0] == 2 && cs[1] == 3 ? sum : 0;
    case 'Yahtzee':
      return counts.length == 1 ? 50 : 0;
    case 'chance':
      return sum;
    default:
      throw ArgumentError('Unknown category: $category');
  }
}
