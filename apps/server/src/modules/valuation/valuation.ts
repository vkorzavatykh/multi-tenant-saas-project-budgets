import Big from 'big.js';

// Money and hours are decimals end to end (ADR-011): decimal strings in, decimal strings out, exact
// arithmetic in between, and rounding only for display (CALC-01). The database does the same with
// numeric when it stores the valuation; these functions are the rules it follows.

/** CALC-01: hours × rate, exact. Both have at most 2 decimals, so the product has at most 4. */
export function valueEntry(hours: string, rate: string): string {
  return new Big(hours).times(rate).toFixed(4);
}

export interface EntryForTotals {
  hours: string;
  /** Null: no rate applied, so the entry is unvalued (CALC-02). */
  valuedAmount: string | null;
}

export interface ProjectTotals {
  /** CALC-03: the sum of the valued amounts; unvalued entries add nothing (CALC-02). */
  consumedAmount: string;
  consumedHours: string;
  /** CALC-02: the hours that have no rate, shown so consumption isn't read as complete. */
  unvaluedHours: string;
}

/** A project's totals. Exact sums, so the order of the entries doesn't matter (CALC-06). */
export function totalsOf(entries: Iterable<EntryForTotals>): ProjectTotals {
  let consumed = new Big(0);
  let hours = new Big(0);
  let unvalued = new Big(0);
  for (const entry of entries) {
    hours = hours.plus(entry.hours);
    if (entry.valuedAmount === null) {
      unvalued = unvalued.plus(entry.hours);
    } else {
      consumed = consumed.plus(entry.valuedAmount);
    }
  }
  return {
    consumedAmount: consumed.toFixed(4),
    consumedHours: hours.toFixed(2),
    unvaluedHours: unvalued.toFixed(2),
  };
}

/** CALC-03: consumed % = consumed budget ÷ budget, as a percentage (budgets are greater than zero). */
export function consumedPercent(consumedAmount: string, budgetAmount: string): Big {
  return new Big(consumedAmount).times(100).div(budgetAmount);
}

/** CALC-01: an amount for display, rounded half up to 2 decimals. */
export function roundForDisplay(amount: string): string {
  return new Big(amount).round(2, Big.roundHalfUp).toFixed(2);
}

/** Percentages are shown with no decimals, rounded half up (docs/domain.md §7). */
export function roundPercentForDisplay(percent: Big): string {
  return percent.round(0, Big.roundHalfUp).toFixed(0);
}
