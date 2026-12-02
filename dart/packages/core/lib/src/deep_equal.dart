/// Pure structural equality, used to compare a sensor's returned actuals
/// against the values captured from the document, and a conformance artifact
/// against its golden. Lists, maps and sets compare by content; everything
/// else by `==` — so a custom parameter type's value compares the way its own
/// class says it does.
bool deepEqual(Object? a, Object? b) {
  if (identical(a, b)) return true;
  if (a is List) {
    if (b is! List || a.length != b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (a is Map) {
    if (b is! Map || a.length != b.length) return false;
    for (final key in a.keys) {
      if (!b.containsKey(key) || !deepEqual(a[key], b[key])) return false;
    }
    return true;
  }
  if (a is Set) {
    if (b is! Set || a.length != b.length) return false;
    return a.every(b.contains);
  }
  if (b is List || b is Map || b is Set) return false;
  return a == b;
}
