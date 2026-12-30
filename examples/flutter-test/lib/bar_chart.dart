const _bar = 16;
const _gap = 8;
const _unit = 8;

/// A bar per value, as an SVG document.
String barChart(List<int> values) {
  final tallest = values.fold(0, (a, b) => a > b ? a : b);
  final width = _gap + values.length * (_bar + _gap);
  final height = _gap + tallest * _unit + _gap;
  final svg = StringBuffer(
    '<svg xmlns="http://www.w3.org/2000/svg" width="$width" height="$height">\n',
  );
  for (final (i, value) in values.indexed) {
    final x = _gap + i * (_bar + _gap);
    final y = height - _gap - value * _unit;
    svg.write(
      '  <rect x="$x" y="$y" width="$_bar" height="${value * _unit}" fill="#2662a8"/>\n',
    );
  }
  svg.write('</svg>\n');
  return svg.toString();
}
