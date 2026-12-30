// Dart sibling of shapes.steps.ts (bundle 38-comparator-wildcard).
import 'dart:convert';
import 'dart:typed_data';

import 'package:varar/varar.dart';

final square = Uint8List.fromList(utf8.encode('square'));

final fixture = steps<Object?>()
  ..sensor('It looks like this:', () => 'square')
  // Registered first, and still not the one a PNG gets.
  ..comparator(
    'image/*',
    (expected, drawn) =>
        ImageMismatch('compared by image/*', ImageContent('image/gif', square)),
  )
  ..comparator(
    'image/png',
    (expected, drawn) => ImageMismatch(
      'compared by image/png',
      ImageContent('image/png', square),
    ),
  );
