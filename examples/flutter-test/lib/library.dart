typedef Money = ({String currency, double value});

Money gbp(double value) => (currency: 'GBP', value: value);

final feePerDay = gbp(0.5);

Money addMoney(Money a, Money b) {
  if (a.currency != b.currency) {
    throw ArgumentError('cannot add ${b.currency} to ${a.currency}');
  }
  return (currency: a.currency, value: a.value + b.value);
}

typedef Loan = ({String title, DateTime due});

Money lateFee(Loan loan, DateTime returnedOn) {
  final daysLate = returnedOn.difference(loan.due).inDays;
  return gbp((daysLate < 0 ? 0 : daysLate) * feePerDay.value);
}

bool mayBorrow(List<Loan> loans, DateTime on) =>
    loans.every((loan) => !loan.due.isBefore(on));
