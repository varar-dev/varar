// What an image block's target says about the image (ADR 0023): whether it is
// a file beside the oath, and its media type, read off the extension from one
// fixed table. Pure: no file is opened.

const _mediaTypeByExtension = <String, String>{
  'png': 'image/png',
  'jpg': 'image/jpeg',
  'jpeg': 'image/jpeg',
  'gif': 'image/gif',
  'webp': 'image/webp',
  'avif': 'image/avif',
  'svg': 'image/svg+xml',
  'bmp': 'image/bmp',
  'tif': 'image/tiff',
  'tiff': 'image/tiff',
};

// A scheme (`https:`), a path from the root, or a Windows path: none of them
// is a file relative to the oath.
final _notRelative = RegExp(r'^([a-z][a-z0-9+.-]*:|/|\\)', caseSensitive: false);

/// Whether an image block's target is a file relative to the oath.
bool isRelativeFile(String target) => target.isNotEmpty && !_notRelative.hasMatch(target);

/// The media type a target's extension says, or null when it says nothing.
String? mediaTypeOf(String target) {
  final name = target.substring(target.lastIndexOf('/') + 1);
  final dot = name.lastIndexOf('.');
  if (dot <= 0) return null;
  return _mediaTypeByExtension[name.substring(dot + 1).toLowerCase()];
}

/// The extension a produced file of this media type gets; `bin` for one the
/// table does not hold.
String extensionOf(String mediaType) {
  final lower = mediaType.toLowerCase();
  for (final MapEntry(key: extension, value: type) in _mediaTypeByExtension.entries) {
    if (type == lower) return extension;
  }
  return 'bin';
}
