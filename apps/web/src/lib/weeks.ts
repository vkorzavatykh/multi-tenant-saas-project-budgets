import type { Schemas } from './api';

type Week = Schemas['WeekDto'];

/** The weeks from the first to the last, with weeks that have no entries filled in as zero. */
export function continuousWeeks(weeks: readonly Week[]): Week[] {
  const first = weeks[0];
  const last = weeks.at(-1);
  if (!first || !last) {
    return [];
  }
  const byStart = new Map(weeks.map((week) => [week.weekStart, week]));
  const filled: Week[] = [];
  for (
    let date = new Date(`${first.weekStart}T00:00:00Z`);
    date <= new Date(`${last.weekStart}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 7)
  ) {
    const weekStart = date.toISOString().slice(0, 10);
    filled.push(byStart.get(weekStart) ?? { weekStart, consumedAmount: '0.00', hours: '0.00' });
  }
  return filled;
}
