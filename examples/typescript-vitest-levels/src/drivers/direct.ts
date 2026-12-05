import { addMoney, FEE_PER_DAY, GBP, type Loan, lateFee, mayBorrow } from '../library.ts'
import type { LibraryDriver } from './driver.ts'

// The fastest level: calls the domain in process.
export function directDriver(): LibraryDriver {
  let loans: ReadonlyArray<Loan> = []
  return {
    async lend(title, due) {
      loans = [...loans, { title, due }]
    },
    async returnAll(on) {
      return loans.reduce((fee, loan) => addMoney(fee, lateFee(loan, on)), GBP(0))
    },
    async mayBorrow(on) {
      return mayBorrow(loans, on)
    },
    async feePerDay() {
      return FEE_PER_DAY
    },
    async close() {},
  }
}
