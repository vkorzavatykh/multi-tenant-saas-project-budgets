import type { Schemas } from '@/lib/api';
import { day, hours, money } from '@/lib/format';
import { continuousWeeks } from '@/lib/weeks';

type Week = Schemas['WeekDto'];

const HEIGHT = 120;

/** Consumption per week as bars, with the same figures in a table for screen readers. */
export function WeeklyChart({ weeks, currency }: { weeks: readonly Week[]; currency: string }) {
  const series = continuousWeeks(weeks);
  if (series.length === 0) {
    return <p className="text-sm text-muted-foreground">No entries yet.</p>;
  }
  // Bar heights are geometry only; the figures shown come from the strings.
  const max = Math.max(...series.map((week) => Number(week.consumedAmount)), 0);
  const width = series.length * 10;

  return (
    <figure>
      <svg
        viewBox={`0 0 ${String(width)} ${String(HEIGHT)}`}
        preserveAspectRatio="none"
        className="h-40 w-full"
        aria-hidden="true"
      >
        {series.map((week, index) => {
          const height = max === 0 ? 0 : (Number(week.consumedAmount) / max) * (HEIGHT - 4);
          return (
            <rect
              key={week.weekStart}
              x={index * 10 + 1.5}
              y={HEIGHT - height}
              width={7}
              height={height}
              rx={1}
              className="fill-primary/80 hover:fill-primary"
            >
              <title>
                {`Week of ${day(week.weekStart)}: ${money(week.consumedAmount, currency)}, ${hours(week.hours)}`}
              </title>
            </rect>
          );
        })}
      </svg>
      <figcaption className="mt-2 flex justify-between text-xs text-muted-foreground">
        <span>Week of {day(series[0]?.weekStart ?? '')}</span>
        <span>Week of {day(series.at(-1)?.weekStart ?? '')}</span>
      </figcaption>
      <table className="sr-only">
        <caption>Consumption per week</caption>
        <thead>
          <tr>
            <th>Week of</th>
            <th>Consumed</th>
            <th>Hours</th>
          </tr>
        </thead>
        <tbody>
          {series.map((week) => (
            <tr key={week.weekStart}>
              <td>{day(week.weekStart)}</td>
              <td>{money(week.consumedAmount, currency)}</td>
              <td>{hours(week.hours)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
