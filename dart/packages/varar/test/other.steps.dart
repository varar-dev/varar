import 'package:varar/varar.dart';

// A second step file, so a test can prove parameter types cross files.
final other = steps()..param('loud', RegExp(r'[A-Z]+'));
