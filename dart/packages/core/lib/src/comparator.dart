import 'dart:async';
import 'dart:typed_data';

import 'cell_diff.dart';
import 'media_type.dart';
import 'span.dart';

// The comparator port (ADR 0023). Varar compares no images itself: a project
// registers a comparator for a media type, and the core hands it the image the
// oath points at and whatever the sensor returned, untouched. Pure — the core
// opens no file; the comparator does all the reading.

/// The image an oath points at, as a step and a comparator get it. [target] is
/// what the oath says; [path] is the file to read — the shell resolved it;
/// [mediaType] comes from the file name.
final class ImageReference {
  const ImageReference({
    required this.target,
    required this.path,
    required this.mediaType,
    required this.alt,
    this.title,
  });
  final String target;
  final String path;
  final String mediaType;
  final String alt;
  final String? title;
}

/// An image a comparator hands back: what it is, and its bytes.
final class ImageContent {
  const ImageContent(this.mediaType, this.bytes);
  final String mediaType;
  final Uint8List bytes;
}

/// A comparator's answer when the two images differ. [actual] is the image the
/// sensor returned, as a file Varar can write — it is what the image in the
/// oath would have to become. [difference] is an optional picture of how the
/// two differ.
final class ImageMismatch {
  const ImageMismatch(this.summary, this.actual, {this.difference});
  final String summary;
  final ImageContent actual;
  final ImageContent? difference;
}

/// Answers null when the two are the same image, an [ImageMismatch] when not.
/// Throwing fails the step, as a handler's throw does.
typedef Comparator = FutureOr<ImageMismatch?> Function(ImageReference expected, Object? returned);

/// A comparator as a step file registered it: the media type (`image/png`) or
/// whole type (`image/*`) it compares, and where.
final class ComparatorRegistration {
  const ComparatorRegistration({
    required this.mediaType,
    required this.compare,
    this.sourceFile,
    this.sourceLine,
  });
  final String mediaType;
  final Comparator compare;
  final String? sourceFile;
  final int? sourceLine;

  /// Where it was registered, as error messages print it; null when unknown.
  String? get at => sourceFile == null ? null : '$sourceFile:${sourceLine ?? 0}';
}

final _mediaTypePattern = RegExp(r'^[a-z0-9][a-z0-9!#$&^_.+-]*/(\*|[a-z0-9][a-z0-9!#$&^_.+-]*)$');

/// Whether [pattern] is a media type (`image/png`) or a whole type
/// (`image/*`), in lower case.
bool isMediaTypePattern(String pattern) => _mediaTypePattern.hasMatch(pattern);

/// The comparator for a media type: the exact one, else the whole type's.
ComparatorRegistration? findComparator(List<ComparatorRegistration> comparators, String mediaType) {
  final slash = mediaType.indexOf('/');
  final wildcard = slash < 0 ? mediaType : '${mediaType.substring(0, slash)}/*';
  for (final c in comparators) {
    if (c.mediaType == mediaType) return c;
  }
  for (final c in comparators) {
    if (c.mediaType == wildcard) return c;
  }
  return null;
}

/// The label an image cell carries in a [CellMismatch].
const imageLabel = 'image';

/// The expected side of an image cell: the file in the oath, which nobody has
/// read.
final class ImageFile {
  const ImageFile({required this.path, required this.mediaType});
  final String path;
  final String mediaType;
}

/// A comparator's answer as the cell it describes. [cellPath] is the image's
/// file from the project root and [cellSpan] its target in the oath.
CellMismatch imageMismatch(
  ImageMismatch answer,
  ImageReference expected,
  String cellPath,
  Span cellSpan,
  String oathPath,
) {
  FileContent file(String role, ImageContent content) => FileContent(
    path: producedPath(oathPath, cellSpan, role, content.mediaType),
    mediaType: content.mediaType,
    bytes: content.bytes,
  );
  final actual = file('actual', answer.actual);
  final picture = answer.difference;
  return CellMismatch(
    label: imageLabel,
    span: cellSpan,
    expected: Side(
      value: ImageFile(path: cellPath, mediaType: expected.mediaType),
      text: expected.target,
    ),
    actual: Side(value: actual, text: actual.path),
    difference: Difference(
      summary: answer.summary,
      file: picture == null ? null : file('difference', picture),
    ),
  );
}

/// Where a file the run produces goes, relative to the project root.
String producedPath(String oathPath, Span span, String role, String mediaType) =>
    '.varar/artifacts/$oathPath/${span.startLine}-$role.${extensionOf(mediaType)}';
