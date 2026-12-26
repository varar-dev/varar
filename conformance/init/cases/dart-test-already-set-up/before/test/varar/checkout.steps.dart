import 'package:varar/varar.dart';

final checkout =
    steps()..sensor('A basket of {int} items costs {int}', () => [2, 10]);
