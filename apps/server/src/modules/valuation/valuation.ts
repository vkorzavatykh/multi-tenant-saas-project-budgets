import Big from 'big.js';

// Money and hours are decimals end to end (ADR-011): decimal strings in, decimal strings out, exact
// arithmetic in between, and rounding only for display (CALC-01). The database does the same with
// numeric when it stores the valuation; these functions are the rules it follows.

// Quotients that don't terminate (a percentage, a runway) are carried to 40 decimals, far beyond the 2
// that are displayed, so rounding them for display gives the same result as rounding the exact value.
const Precise = Big();
Precise.DP = 40;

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
  return new Precise(consumedAmount).times(100).div(budgetAmount);
}

/** CALC-04: the burn rate covers the last 28 days, today included. */
export const BURN_RATE_DAYS = 28;

/** CALC-04: "today" in the organisation's time zone, as YYYY-MM-DD. */
export function todayIn(timeZone: string, now: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** CALC-04: the first day of the burn-rate window that ends today, today − 27. */
export function burnRateWindowStart(today: string): string {
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - (BURN_RATE_DAYS - 1));
  return date.toISOString().slice(0, 10);
}

/** CALC-04: the valued amount of the window's entries ÷ 4, per week. Exact: amounts have 4 decimals. */
export function burnRatePerWeek(windowAmount: string): Big {
  return new Big(windowAmount).div(BURN_RATE_DAYS / 7);
}

/**
 * CALC-04: remaining budget ÷ burn rate, the weeks left at the current pace. Null unless both are greater
 * than zero: with nothing left or nothing being spent, there's no runway to show.
 */
export function runwayWeeks(
  budgetAmount: string,
  consumedAmount: string,
  burnRate: Big,
): Big | null {
  const remaining = new Precise(budgetAmount).minus(consumedAmount);
  return remaining.gt(0) && burnRate.gt(0) ? remaining.div(burnRate) : null;
}

/** CALC-01: an amount for display, rounded half up to 2 decimals. */
export function roundForDisplay(amount: string | Big): string {
  return new Big(amount).round(2, Big.roundHalfUp).toFixed(2);
}

/** Percentages are shown with no decimals, rounded half up (docs/domain.md §7). */
export function roundPercentForDisplay(percent: Big): string {
  return percent.round(0, Big.roundHalfUp).toFixed(0);
}

/** The thresholds an alert is raised at, in percent of the budget (docs/domain.md §5). */
export const ALERT_THRESHOLDS = [75, 90, 100] as const;

/**
 * ALR-01: the thresholds a project's consumption has reached: consumed × 100 ≥ budget × threshold, exact.
 * Only valued amounts count (ALR-03); the evaluation in the database follows the same rule.
 */
export function crossedThresholds(consumedAmount: string, budgetAmount: string): number[] {
  const consumed = new Big(consumedAmount).times(100);
  return ALERT_THRESHOLDS.filter((threshold) =>
    consumed.gte(new Big(budgetAmount).times(threshold)),
  );
}

/** ALR-01, ALR-02: which alerts to raise and which open ones to resolve. */
export function alertChanges(
  crossed: readonly number[],
  open: readonly number[],
): { raise: number[]; resolve: number[] } {
  return {
    raise: crossed.filter((threshold) => !open.includes(threshold)),
    resolve: open.filter((threshold) => !crossed.includes(threshold)),
  };
}
