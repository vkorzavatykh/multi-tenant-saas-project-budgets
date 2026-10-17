import { cn } from 'cn';

/**
 * Consumed % as a bar, drawn with SVG attributes rather than inline styles so the CSP needs no
 * exception. Over 100% the bar is full and turns red.
 */
export function ConsumptionBar({ percent, className }: { percent: string; className?: string }) {
  const value = Number(percent);
  return (
    <svg
      className={cn('h-1.5 w-full overflow-hidden rounded-full', className)}
      viewBox="0 0 100 2"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <rect width="100" height="2" className="fill-muted" />
      <rect
        width={Math.min(Math.max(value, 0), 100)}
        height="2"
        className={
          value > 100 ? 'fill-destructive' : value >= 90 ? 'fill-amber-500' : 'fill-primary'
        }
      />
    </svg>
  );
}
