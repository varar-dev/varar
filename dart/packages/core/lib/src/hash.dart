/// FNV-1a (32-bit) change-detector over UTF-16 code units. Not a security
/// hash. The `fnv1a:` prefix namespaces the algorithm.
String hashSource(String source) {
  var h = 0x811c9dc5;
  for (var i = 0; i < source.length; i++) {
    h ^= source.codeUnitAt(i);
    // The 32-bit FNV prime multiply with wraparound, split in two 16-bit
    // halves so it stays exact where ints are doubles (dart2js).
    final low = (h & 0xffff) * 0x01000193;
    final high = (((h >>> 16) * 0x01000193) & 0xffff) << 16;
    h = (low + high) & 0xffffffff;
  }
  return 'fnv1a:${h.toRadixString(16).padLeft(8, '0')}';
}
