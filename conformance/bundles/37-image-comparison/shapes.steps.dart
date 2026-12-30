// Dart sibling of shapes.steps.ts (bundle 37-image-comparison).
//
// An image block is the last slot of the step before it (ADR 0023). The
// comparators here decode nothing and open nothing: a "drawing" is a word, and
// it is the right one when it is the image's alt text.
import 'dart:convert';
import 'dart:typed_data';

import 'package:varar/varar.dart';

typedef Ctx = ({String shape});

const corners = {'circle': 0, 'triangle': 3, 'square': 4};

Uint8List bytes(String text) => Uint8List.fromList(utf8.encode(text));

final fixture = steps<Ctx>(() => (shape: ''))
  ..stimulus('I draw a {emph}', (Ctx state, String shape) => (shape: shape))
  // The image block is the handler's last argument.
  ..stimulus(
    'I trace this:',
    (Ctx state, ImageReference image) => (shape: image.alt),
  )
  // One slot, the image: the return IS the drawing.
  ..sensor('It looks like this:', (Ctx state) => state.shape)
  ..sensor('As a bitmap it looks like this:', (Ctx state) => state.shape)
  ..sensor('As a photo it looks like this:', (Ctx state) => state.shape)
  // Two slots: the parameter, then the image.
  ..sensor(
    'It has {int} corners and looks like this:',
    (Ctx state) => [corners[state.shape], state.shape],
  )
  // A slot with nothing returned for it.
  ..sensor('I forget what it looks like:', (Ctx state) {})
  // No picture of the difference.
  ..comparator(
    'image/svg+xml',
    (expected, drawn) => drawn == expected.alt
        ? null
        : ImageMismatch(
            'a $drawn, not a ${expected.alt}',
            ImageContent('image/svg+xml', bytes('$drawn')),
          ),
  )
  // With a picture of the difference.
  ..comparator(
    'image/png',
    (expected, drawn) => drawn == expected.alt
        ? null
        : ImageMismatch(
            'a $drawn, not a ${expected.alt}',
            ImageContent('image/png', bytes('$drawn')),
            difference: ImageContent(
              'image/png',
              bytes('${expected.alt} / $drawn'),
            ),
          ),
  );
