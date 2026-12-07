import 'package:material_ui/material_ui.dart';

/// The counter app Flutter starts every project with, cut down to its
/// essentials.
class CounterApp extends StatelessWidget {
  const CounterApp({super.key});

  @override
  Widget build(BuildContext context) => const MaterialApp(home: CounterPage());
}

class CounterPage extends StatefulWidget {
  const CounterPage({super.key});

  @override
  State<CounterPage> createState() => _CounterPageState();
}

class _CounterPageState extends State<CounterPage> {
  int _count = 0;

  @override
  Widget build(BuildContext context) => Scaffold(
    body: Center(child: Text('$_count', key: const Key('count'))),
    floatingActionButton: FloatingActionButton(
      tooltip: 'Increment',
      onPressed: () => setState(() => _count++),
      child: const Icon(Icons.add),
    ),
  );
}
