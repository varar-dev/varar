import 'errors.dart';
import 'span.dart';

/// Where a failure POINTS in the .md: a mismatch anchors at its first failing
/// span (a table cell, an inline capture, or a doc string's fence body),
/// anything else at the fallback — the step's match. The single source of
/// truth for failure locations; the conformance trace pins it as
/// `failure.anchor`.
Span failureAnchor(Object? error, Span fallback) {
  if (error is CellMismatchError) {
    for (final cell in error.cells) {
      if (!cell.ok) return cell.span;
    }
  }
  return fallback;
}
