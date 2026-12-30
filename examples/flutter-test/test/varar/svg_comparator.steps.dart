import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:varar/varar.dart';

// Varar compares no images itself. This is the project's comparator for SVG:
// it reads the image the oath points at and compares it, as text, with the SVG
// a sensor returned. When they differ it hands back what the sensor drew;
// Varar writes that under .varar/artifacts/ and names it in the run result.
final svgComparator =
    steps()..comparator('image/svg+xml', (expected, returned) {
      if (returned is! String) {
        throw ArgumentError(
          'a sensor followed by an SVG must return the SVG as text',
        );
      }
      final actual = ImageContent(
        'image/svg+xml',
        Uint8List.fromList(utf8.encode(returned)),
      );
      final baseline = File(expected.path);
      if (!baseline.existsSync()) {
        return ImageMismatch('there is no such image yet', actual);
      }
      final wanted = baseline.readAsStringSync();
      if (wanted == returned) return null;

      final want = wanted.split('\n');
      final got = returned.split('\n');
      var line = got.length;
      for (var i = 0; i < got.length; i++) {
        if (i >= want.length || got[i] != want[i]) {
          line = i;
          break;
        }
      }
      return ImageMismatch('differs from line ${line + 1}', actual);
    });
