import 'package:varar_example_flutter_test/library.dart';
import 'package:varar/varar.dart';

typedef Ctx = ({List<Loan> loans, Money fee, bool granted});

const _months = [
  'January', 'February', 'March', 'April', 'May', 'June', //
  'July', 'August', 'September', 'October', 'November', 'December',
];

// The document's date notation — "June 1, 2026".
DateTime _parseDate(String raw) {
  final [month, day, year] = raw.replaceAll(',', '').split(' ');
  return DateTime.utc(
    int.parse(year),
    _months.indexOf(month) + 1,
    int.parse(day),
  );
}

String _formatDate(DateTime d) => '${_months[d.month - 1]} ${d.day}, ${d.year}';

// "£2.50" or "50p".
Money _parseMoney(String raw) =>
    raw.endsWith('p')
        ? gbp(double.parse(raw.substring(0, raw.length - 1)) / 100)
        : gbp(double.parse(raw.substring(1)));

String _formatMoney(Money m) =>
    m.value < 1
        ? '${(m.value * 100).round()}p'
        : '£${m.value.toStringAsFixed(2)}';

final library =
    steps<Ctx>(() => (loans: const <Loan>[], fee: gbp(0), granted: false))
      ..param(
        'date',
        RegExp(r'[A-Z][a-z]+ \d{1,2}, \d{4}'),
        _parseDate,
        _formatDate,
      )
      ..param(
        'money',
        RegExp(r'£(?=.*\d.*)[-+]?\d*(?:\.(?=\d.*))?\d*|\d+p'),
        _parseMoney,
        _formatMoney,
      )
      ..stimulus(
        'borrowed {emph}, due back on {date}',
        (Ctx state, String title, DateTime due) => (
          loans: [...state.loans, (title: title, due: due)],
          fee: state.fee,
          granted: state.granted,
        ),
      )
      ..stimulus(
        'returns it on {date}',
        (Ctx state, DateTime returnedOn) => (
          loans: state.loans,
          fee: state.loans.fold(
            gbp(0),
            (fee, loan) => addMoney(fee, lateFee(loan, returnedOn)),
          ),
          granted: state.granted,
        ),
      )
      ..sensor('owes a {money} late fee', (Ctx state) => state.fee)
      ..sensor('{money} for each day overdue', () => feePerDay)
      ..stimulus(
        'asks to borrow {emph} on {date}',
        (Ctx state, String title, DateTime on) => (
          loans: state.loans,
          fee: state.fee,
          granted: mayBorrow(state.loans, on),
        ),
      )
      ..sensor('the library refuses', (Ctx state) {
        if (state.granted) throw StateError('expected the library to refuse');
      })
      ..sensor('the library agrees', (Ctx state) {
        if (!state.granted) throw StateError('expected the library to agree');
      });
