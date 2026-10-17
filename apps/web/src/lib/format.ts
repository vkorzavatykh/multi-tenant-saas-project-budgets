// Amounts arrive as decimal strings already rounded for display (ADR-011, domain §7). Intl formats a
// numeric string exactly, so nothing passes through a floating-point number on the way to the screen.

export function money(amount: string, currency: string): string {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(
    amount as Intl.StringNumericLiteral,
  );
}

export function hours(value: string): string {
  return `${new Intl.NumberFormat(undefined, { minimumFractionDigits: 2 }).format(value as Intl.StringNumericLiteral)} h`;
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

/** A calendar date (YYYY-MM-DD), shown as that date wherever the browser is. */
export function day(value: string): string {
  return dateFormat.format(new Date(`${value}T00:00:00Z`));
}
