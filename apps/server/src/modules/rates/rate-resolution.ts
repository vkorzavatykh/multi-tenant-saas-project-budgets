/** A rate as the resolution needs it. Dates are `YYYY-MM-DD`, so they compare as strings. */
export interface RateRecord {
  id: string;
  personId: string;
  /** Null: the person's default rate. */
  projectId: string | null;
  rate: string;
  effectiveFrom: string;
}

/**
 * RATE-02: an entry's rate is the person's project rate on the entry's date; otherwise the person's
 * default rate on that date; otherwise there is none. Within a scope, the rate on a date is the one with
 * the latest start on or before it, valid until the next one starts (RATE-01).
 */
export function resolveRate(
  rates: readonly RateRecord[],
  entry: { personId: string; projectId: string; workDate: string },
): RateRecord | undefined {
  const latestIn = (inScope: (rate: RateRecord) => boolean): RateRecord | undefined => {
    let latest: RateRecord | undefined;
    for (const rate of rates) {
      if (
        rate.personId === entry.personId &&
        inScope(rate) &&
        rate.effectiveFrom <= entry.workDate &&
        (!latest || rate.effectiveFrom > latest.effectiveFrom)
      ) {
        latest = rate;
      }
    }
    return latest;
  };
  return (
    latestIn((rate) => rate.projectId === entry.projectId) ??
    latestIn((rate) => rate.projectId === null)
  );
}

/** RATE-04: a rate is positive and has at most 2 decimals; numeric(10,2) holds 8 digits before. */
export const RATE_PATTERN = /^(?!0+(?:\.0{1,2})?$)\d{1,8}(?:\.\d{1,2})?$/;

export function isValidRate(value: string): boolean {
  return RATE_PATTERN.test(value);
}
