// Dart sibling of boundaries.steps.ts (bundle 24-matching-boundaries).
import 'package:varar/varar.dart';

final fixture = steps()
  // `kg` is glued to the parameter: in a sentence it is part of the word `5kg`.
  ..stimulus('it weighs {int}kg', () {})
  // `(s)` may be absent, so the sentence's word is `cucumber` or `cucumbers`.
  ..stimulus('I have {int} cucumber(s) in my belly', () {})
  // Only one of `red` and `green` is ever in the sentence.
  ..stimulus('the light is red/green', () {})
  // Matches inside `blog in`: an expression is not anchored to word boundaries.
  ..stimulus('log in', () {})
  ..stimulus('the café serves {int} crêpes today', () {})
  // No word at all to recognise it by.
  ..stimulus('{int}%', () {});
