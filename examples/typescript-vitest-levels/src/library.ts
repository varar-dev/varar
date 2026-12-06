export type Money = {
  readonly currency: string
  readonly value: number
}

export const GBP = (value: number): Money => ({ currency: 'GBP', value })

export const FEE_PER_DAY = GBP(0.5)

export function addMoney(a: Money, b: Money): Money {
  if (a.currency !== b.currency) throw new Error(`cannot add ${b.currency} to ${a.currency}`)
  return { currency: a.currency, value: a.value + b.value }
}

export type Loan = {
  readonly title: string
  readonly due: Date
}

const MS_PER_DAY = 24 * 60 * 60 * 1000

export function lateFee(loan: Loan, returnedOn: Date): Money {
  const daysLate = Math.max(0, (returnedOn.getTime() - loan.due.getTime()) / MS_PER_DAY)
  return GBP(daysLate * FEE_PER_DAY.value)
}

export function mayBorrow(loans: ReadonlyArray<Loan>, on: Date): boolean {
  return loans.every((loan) => loan.due.getTime() >= on.getTime())
}

// The application: the one place that holds the loans and applies the rules.
// Every level ends up here — called directly, or reached through HTTP.
export interface Library {
  lend(title: string, due: Date): void
  returnAll(on: Date): Money
  mayBorrow(on: Date): boolean
  feePerDay(): Money
}

export function createLibrary(): Library {
  let loans: ReadonlyArray<Loan> = []
  return {
    lend(title, due) {
      loans = [...loans, { title, due }]
    },
    returnAll(on) {
      return loans.reduce((fee, loan) => addMoney(fee, lateFee(loan, on)), GBP(0))
    },
    mayBorrow(on) {
      return mayBorrow(loans, on)
    },
    feePerDay() {
      return FEE_PER_DAY
    },
  }
}
