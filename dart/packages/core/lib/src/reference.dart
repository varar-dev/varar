import 'ast.dart';

// Reuse is a link (ADR 0016). A candidate block whose entire content is a
// single Markdown link to an oath section is a REFERENCE BLOCK: it splices
// that section's steps in at its own position instead of being prose.
//
// Everything here is pure text and path arithmetic — no filesystem.

final class Reference {
  const Reference({required this.path, required this.slug, required this.text});

  /// The referenced oath's path, resolved against the referring doc's own.
  final String path;

  /// The GFM slug of the referenced heading, or '' for a whole-file link.
  final String slug;

  /// The link's visible text, as written.
  final String text;
}

final _linkOnly = RegExp(r'^\[([^\]]*)\]\(\s*([^\s)]+)\s*\)$');
final _protocol = RegExp(r'^[a-z][a-z0-9+.-]*:', caseSensitive: false);

/// A candidate is a reference block iff its whole text is one Markdown link
/// whose target is oath-shaped.
Reference? referenceOf(String text, String fromPath) {
  final m = _linkOnly.firstMatch(text.trim());
  if (m == null) return null;
  final linkText = m.group(1) ?? '';
  final target = m.group(2) ?? '';
  if (target.startsWith('#')) {
    return Reference(path: fromPath, slug: _normalizeSlug(target.substring(1)), text: linkText);
  }
  final hash = target.indexOf('#');
  final filePart = hash == -1 ? target : target.substring(0, hash);
  final fragment = hash == -1 ? '' : target.substring(hash + 1);
  // Only a relative Markdown path is a reference.
  if (!filePart.endsWith('.md') || _protocol.hasMatch(filePart)) return null;
  if (filePart.startsWith('/')) return null;
  return Reference(
    path: joinPosix(_dirnamePosix(fromPath), filePart),
    slug: _normalizeSlug(fragment),
    text: linkText,
  );
}

final _code = RegExp(r'`([^`]*)`');
final _strong = RegExp(r'\*\*([^*]*)\*\*');
final _emphStar = RegExp(r'\*([^*]*)\*');
final _emphUnderscore = RegExp(r'_([^_]*)_');
final _notSlug = RegExp(r'[^\p{L}\p{N} _-]', unicode: true);

/// GitHub's heading anchors: inline markup dropped, lowercased, spaces to
/// hyphens, everything else that isn't a word character or hyphen removed.
String slugify(String headingText) {
  String inner(Match m) => m.group(1) ?? '';
  return _normalizeSlug(
    headingText
        .replaceAllMapped(_code, inner)
        .replaceAllMapped(_strong, inner)
        .replaceAllMapped(_emphStar, inner)
        .replaceAllMapped(_emphUnderscore, inner),
  );
}

// One hyphen per space, not per run of them: GitHub leaves the gap where it
// dropped punctuation, and the link has to work there too.
String _normalizeSlug(String s) =>
    s.trim().toLowerCase().replaceAll(_notSlug, '').replaceAll(' ', '-');

String _dirnamePosix(String path) {
  final i = path.lastIndexOf('/');
  return i == -1 ? '' : path.substring(0, i);
}

/// POSIX path arithmetic on oath paths (always '/'-separated, relative to the
/// workspace root).
String joinPosix(String dir, String rel) {
  final segments = dir == '' ? <String>[] : dir.split('/');
  for (final segment in rel.split('/')) {
    if (segment == '' || segment == '.') continue;
    if (segment != '..') {
      segments.add(segment);
    } else if (segments.isNotEmpty && segments.last != '..') {
      segments.removeLast();
    } else {
      // Nothing left to climb out of: an oath above the root keeps its `../`.
      segments.add('..');
    }
  }
  return segments.join('/');
}

/// Every reference block in a document, in document order.
List<Reference> references(Doc doc) {
  final out = <Reference>[];
  for (final ex in doc.examples) {
    final primary = ex.body.first;
    if (primary is! TextBlock) continue;
    final ref = referenceOf(primary.text, doc.path);
    if (ref != null) out.add(ref);
  }
  return out;
}

/// What `plan()` needs to resolve references: every oath by path, plus which
/// sections are consumed by a reference somewhere in the project.
final class OathWorkspace {
  const OathWorkspace(this.docs, this.referenced);
  final Map<String, Doc> docs;

  /// `path#slug` for every referenced section; a whole-file reference is
  /// recorded as `path#`.
  final Set<String> referenced;
}

String sectionKey(String path, String slug) => '$path#$slug';

/// The workspace with no references at all: what a caller planning a single
/// document in isolation passes.
OathWorkspace emptyWorkspace() => const OathWorkspace({}, {});

OathWorkspace buildWorkspace(List<Doc> docs) {
  final byPath = {for (final doc in docs) doc.path: doc};
  final referenced = {
    for (final doc in docs)
      for (final ref in references(doc)) sectionKey(ref.path, ref.slug),
  };
  return OathWorkspace(byPath, referenced);
}

/// The candidates that make up a section: those whose heading chain contains
/// the slug. A whole-file reference ('' slug) is every candidate.
List<Example> sectionCandidates(Doc doc, String slug) {
  if (slug == '') return doc.examples;
  return [
    for (final ex in doc.examples)
      if (ex.scopeStack.any((h) => slugify(h) == slug)) ex,
  ];
}
